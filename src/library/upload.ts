// Image files dropped onto the library are added to the vault as `file`
// clips. Each is decoded just far enough to know its size, hashed, and
// queued in the outbox, so it shows at once; the offscreen document writes
// it into the folder and makes a display copy where one is needed.

import { queueClip } from '../shared/db';
import { uuidv7 } from '../shared/ids';
import { imageTypeOf } from '../shared/image';
import { sha256 } from '../shared/sha256';
import type { Clip } from '../shared/types';
import { droppedFilePath, EXTENSIONS } from '../vault/format';

export { formatName, SUPPORTED_FORMATS } from '../shared/image';

/** Files decoded at the same time. */
const DECODE_CONCURRENCY = 4;

/** How many dragged entries are images we can take (only types are known during a drag). */
export function countImages(items: Iterable<{ kind: string; type: string }>): number {
  let n = 0;
  for (const item of items) if (item.kind === 'file' && imageTypeOf({ type: item.type, name: '' })) n++;
  return n;
}

export interface Rejected {
  name: string;
  reason: string;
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
  image: { sha256: string; width: number; height: number },
  createdAt: number,
): Clip {
  // `imageTypeOf` only accepts types Ponds can write, so there is always an extension.
  const extension = EXTENSIONS[type]!;
  return {
    id: uuidv7(createdAt),
    kind: 'file',
    createdAt,
    updatedAt: createdAt,
    note: '',
    media: {
      path: droppedFilePath(file.name, extension),
      sha256: image.sha256,
      size: file.size,
      width: image.width,
      height: image.height,
    },
    content: '',
  };
}

/** Queues dropped files as `file` clips, calling `hooks.added` for each. */
export async function importFiles(files: File[], hooks: UploadHooks): Promise<UploadResult> {
  const rejected: Rejected[] = [];
  const accepted: { file: File; type: string; createdAt: number }[] = [];
  const now = Date.now();
  for (const file of files) {
    const type = imageTypeOf(file);
    if (type) accepted.push({ file, type, createdAt: 0 });
    else rejected.push({ name: file.name, reason: 'not a supported image' });
  }
  // Newest first in the grid, so the first file dropped gets the latest time and leads.
  accepted.forEach((a, i) => (a.createdAt = now + (accepted.length - 1 - i)));

  const ids: string[] = [];
  await eachLimited(accepted, DECODE_CONCURRENCY, async ({ file, type, createdAt }) => {
    try {
      const bitmap = await createImageBitmap(file);
      const { width, height } = bitmap;
      bitmap.close();
      const clip = fileClip(file, type, { sha256: await sha256(file), width, height }, createdAt);
      await queueClip({ id: clip.id, clip, media: file, queuedAt: Date.now() });
      ids.push(clip.id);
      hooks.added(clip);
    } catch (error) {
      console.warn('[ponds] could not add', file.name, error);
      rejected.push({ name: file.name, reason: 'couldn’t be read' });
    }
  });
  return { ids, rejected };
}

/** Runs `task` over `list` with at most `limit` at once, starting them in order. */
async function eachLimited<T>(list: T[], limit: number, task: (value: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < list.length) await task(list[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
}
