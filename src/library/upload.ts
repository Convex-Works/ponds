// Image and video files dropped onto the library are added to the vault as
// `file` clips. Each is decoded just far enough to know its size (and a
// video's length and poster), hashed, and queued in the outbox, so it shows
// at once; the offscreen document writes it into the folder and makes a
// display copy where one is needed.

import { queueClip } from '../shared/db';
import { uuidv7 } from '../shared/ids';
import { isVideoType, MAX_VIDEO_BYTES, mediaTypeOf } from '../shared/media';
import { sha256 } from '../shared/sha256';
import type { Clip, ClipMedia } from '../shared/types';
import { probeVideo, videoPoster } from '../shared/video';
import { droppedFilePath, EXTENSIONS } from '../vault/format';

export { formatName, SUPPORTED_FORMATS } from '../shared/media';

/** Files decoded at the same time. */
const DECODE_CONCURRENCY = 4;

/** How many dragged entries are images or videos we can take (only types are known during a drag). */
export function countMedia(items: Iterable<{ kind: string; type: string }>): number {
  let n = 0;
  for (const item of items) if (item.kind === 'file' && mediaTypeOf({ type: item.type, name: '' })) n++;
  return n;
}

export interface Rejected {
  name: string;
  reason: 'unsupported' | 'too large' | 'unreadable' | 'unsaved';
}

export interface UploadHooks {
  /** A clip was queued and can be shown. Called as each is ready; `createdAt` keeps drop order. */
  added(clip: Clip): void;
}

export interface UploadResult {
  ids: string[];
  rejected: Rejected[];
}

/** The `file` clip for a dropped file. Pure. */
export function fileClip(
  file: { name: string; size: number },
  type: string,
  media: Omit<ClipMedia, 'path' | 'size'>,
  createdAt: number,
): Clip {
  // `mediaTypeOf` only accepts types Ponds can write, so there is always an extension.
  const extension = EXTENSIONS[type]!;
  return {
    id: uuidv7(createdAt),
    kind: 'file',
    createdAt,
    updatedAt: createdAt,
    note: '',
    media: { path: droppedFilePath(file.name, extension), size: file.size, ...media },
    content: '',
  };
}

/** Queues dropped files as `file` clips, calling `hooks.added` for each. */
export async function importFiles(files: File[], hooks: UploadHooks): Promise<UploadResult> {
  const rejected: Rejected[] = [];
  const accepted: { file: File; type: string; createdAt: number }[] = [];
  const now = Date.now();
  for (const file of files) {
    const type = mediaTypeOf(file);
    if (!type) rejected.push({ name: file.name, reason: 'unsupported' });
    else if (isVideoType(type) && file.size > MAX_VIDEO_BYTES) rejected.push({ name: file.name, reason: 'too large' });
    else accepted.push({ file, type, createdAt: 0 });
  }
  // Newest first in the grid, so the first file dropped gets the latest time and leads.
  accepted.forEach((a, i) => (a.createdAt = now + (accepted.length - 1 - i)));

  const ids: string[] = [];
  await eachLimited(accepted, DECODE_CONCURRENCY, async ({ file, type, createdAt }) => {
    try {
      const video = isVideoType(type);
      const [size, poster] = video ? await Promise.all([probeVideo(file), videoPoster(file)]) : [await imageSize(file)];
      const clip = fileClip(file, type, { sha256: await sha256(file), ...size }, createdAt);
      await queueClip({ id: clip.id, clip, media: file, ...(poster ? { poster } : {}), queuedAt: Date.now() });
      ids.push(clip.id);
      hooks.added(clip);
    } catch (error) {
      console.warn('[ponds] could not add', file.name, error);
      rejected.push({ name: file.name, reason: 'unreadable' });
    }
  });
  return { ids, rejected };
}

async function imageSize(file: Blob): Promise<{ width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  bitmap.close();
  return { width, height };
}

/** Runs `task` over `list` with at most `limit` at once, starting them in order. */
async function eachLimited<T>(list: T[], limit: number, task: (value: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < list.length) await task(list[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
}
