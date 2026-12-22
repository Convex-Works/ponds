// Brings the browser's cache in line with the vault folder: finds the image
// and video files, reads the clip records, pairs them (reconcile.ts), writes
// back the records that moved or changed and creates records for new files. A scan
// that finds nothing new writes nothing, so watching the folder can't loop.
//
// It works in two passes so a large folder shows its clips at once:
//
// 1. Without hashing: list and stat every file and read every record. A
//    file's hash is known when the `files` cache has it at the same size and
//    modified time, or, on first sight (empty cache, e.g. after a
//    reinstall), when the record at its path gives the same byte size. What
//    that settles is applied right away.
// 2. Hash the rest one by one, settling and applying in small batches so the
//    library fills while it runs. Only this pass reports progress (and pass
//    1 on a folder's first scan, when there is nothing to show yet).

import {
  allFileEntries,
  deleteClips,
  deleteFileEntries,
  deleteThumbs,
  listClips,
  listOutbox,
  outboxIds,
  putClips,
  putFileEntries,
  putThumb,
  thumbHashes,
} from '../shared/db';
import { uuidv7 } from '../shared/ids';
import { displayCopy, isVideoType, MAX_VIDEO_BYTES, mediaTypeOf, needsDisplayCopy } from '../shared/media';
import { emit } from '../shared/messages';
import { sha256 } from '../shared/sha256';
import type { Clip, ClipMedia, FileEntry } from '../shared/types';
import { probeVideo, videoPoster } from '../shared/video';
import { ClipFormatError, CLIP_FILE, clipDir, CLIPS_DIR, isHiddenName, TRASH_DAYS, TRASH_DIR } from './format';
import { exists, isNotFound, list, removeDir, removeFile, walk } from './fs';
import { settle, type ReconcilePlan, type RecordRef, type ScannedImage } from './reconcile';
import { readPage, readRecord, rewriteRecord, writeRecord, type ClipRecord } from './records';

const DAY = 24 * 60 * 60 * 1000;
/** Pass 2 applies what it learned after this many hashed files, or this long, whichever comes first. */
const BATCH_FILES = 25;
const BATCH_MS = 500;

export interface ScanOptions {
  /** Checked between files: true when the scan should stop (another vault opened, or a user edit is waiting). */
  shouldStop?: () => boolean;
  /** Pixel size of an image, or size and length (seconds) of a video, by its `type`; throws when it can't be read. */
  decode?: (blob: Blob, type: string) => Promise<{ width: number; height: number; duration?: number }>;
  /** A WebP for the grid: an image's display copy, or a video's poster. */
  displayCopy?: (blob: Blob, width: number, height: number, type: string) => Promise<Blob>;
  /**
   * Hashing progress (pass 2), `total` files to hash. Also `(0, 0)` while
   * pass 1 reads a folder seen for the first time. Never called by a routine
   * scan that has nothing to hash.
   */
  onProgress?: (done: number, total: number) => void;
  /** Record health is known before hashing files and generating previews. */
  onRecordsRead?: (damaged: number) => Promise<void>;
  now?: () => number;
}

export interface ScanResult {
  /** Clips added, changed or removed in the mirror, or given a display copy. */
  changed: string[];
  /** Records that couldn't be read (left untouched). */
  damaged: number;
  /** Stopped early. What was settled so far is applied; scan again to finish. */
  stopped: boolean;
}

/**
 * Pixel size without a full decode where there is a DOM (the offscreen
 * document): an <img> knows its natural size once loaded. Else a bitmap.
 */
async function decodeSize(blob: Blob): Promise<{ width: number; height: number }> {
  if (typeof document !== 'undefined') {
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('Not a decodable image'));
        image.src = url;
      });
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('Not a decodable image');
      return { width: image.naturalWidth, height: image.naturalHeight };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const bitmap = await createImageBitmap(blob);
  try {
    return { width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

/** Unchanged JSON regardless of key order (records parsed from disk and clips built by capture list keys differently). */
function sameClip(a: Clip | undefined, b: Clip): boolean {
  const sorted = (_key: string, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : 1)))
      : value;
  return !!a && JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
}

const decodable = (entry: FileEntry) => entry.width > 0 && entry.height > 0;
const mediaOf = ({ lastModified: _, ...media }: FileEntry): ClipMedia => media;
const typeOf = (path: string) => mediaTypeOf({ type: '', name: path });

export async function scan(root: FileSystemDirectoryHandle, options: ScanOptions = {}): Promise<ScanResult> {
  const shouldStop = options.shouldStop ?? (() => false);
  const decode = options.decode ?? ((blob, type) => (isVideoType(type) ? probeVideo(blob) : decodeSize(blob)));
  const makeCopy =
    options.displayCopy ?? ((blob, width, height, type) => (isVideoType(type) ? videoPoster(blob) : displayCopy(blob, width, height)));
  const now = options.now?.() ?? Date.now();

  // ── pass 1: list files and records ──
  const cache = new Map((await allFileEntries()).map((entry) => [entry.path, entry]));
  /** Every media path present, readable or not: their cache entries stay. */
  const present = new Set<string>();
  /** Readable files, with their stat, waiting to be known. */
  const stats = new Map<string, { file: File; handle: FileSystemFileHandle }>();
  /** Present but not readable now (iCloud placeholders, files another app holds). */
  const unreadable = new Set<string>();

  for await (const walked of walk(root)) {
    if (shouldStop()) return { changed: [], damaged: 0, stopped: true };
    const { path } = walked;
    const type = typeOf(path);
    if (!type) continue;
    present.add(path);
    if (walked.placeholder) {
      if (!stats.has(path)) unreadable.add(path);
      continue;
    }
    try {
      const file = await walked.handle.getFile();
      if (isVideoType(type) && file.size > MAX_VIDEO_BYTES) {
        present.delete(path);
        unreadable.delete(path);
        continue;
      }
      stats.set(path, { file, handle: walked.handle });
      unreadable.delete(path); // a real file beats a placeholder listed before it
    } catch (error) {
      if (isNotFound(error)) present.delete(path); // gone while we looked
      else unreadable.add(path);
    }
  }

  // First sight of this folder (just chosen, or after a reinstall): nothing is shown yet, so say we're reading.
  if (cache.size === 0 && stats.size > 0) options.onProgress?.(0, 0);

  const outbox = await listOutbox();
  const queued = new Set(outbox.map((entry) => entry.id));
  // A queued clip's file may already be in the folder (a write cut short): not a new clip.
  const reserved = new Set(outbox.map((entry) => entry.clip.media.sha256));
  const mirror = new Map((await listClips()).map((clip) => [clip.id, clip]));
  const records = new Map<string, ClipRecord>();
  const damaged = new Set<string>();

  for (const entry of await list(root, CLIPS_DIR)) {
    if (shouldStop()) return { changed: [], damaged: 0, stopped: true };
    const id = entry.name;
    if (entry.kind !== 'directory' || isHiddenName(id) || queued.has(id)) continue;
    try {
      const parsed = await readRecord(root, id);
      if (parsed) records.set(id, parsed.clip);
      // Not downloaded yet: unreadable for now, which also holds back new clips.
      else if (await exists(root, `${clipDir(id)}/.${CLIP_FILE}.icloud`)) damaged.add(id);
    } catch (error) {
      if (!(error instanceof ClipFormatError) && !(error instanceof DOMException && !isNotFound(error))) throw error;
      damaged.add(id);
    }
  }

  await options.onRecordsRead?.(damaged.size);
  const recordAt = new Map<string, ClipRecord>();
  for (const record of [...records.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!recordAt.has(record.media.path)) recordAt.set(record.media.path, record);
  }

  /** Known media files, by path. */
  const known = new Map<string, FileEntry>();
  /** Files not paired yet (their hash is known). */
  let files: ScannedImage[] = [];
  /** Readable files whose hash isn't known yet: pass 2. */
  const pending = new Set<string>();
  const learned: FileEntry[] = [];
  const know = (entry: FileEntry) => {
    if (!decodable(entry)) return; // cached so it isn't hashed again, but not a clip
    known.set(entry.path, entry);
    files.push({ path: entry.path, sha256: entry.sha256 });
  };

  for (const [path, { file }] of stats) {
    const cached = cache.get(path);
    const record = recordAt.get(path);
    if (cached && cached.size === file.size && cached.lastModified === file.lastModified) {
      know(cached);
    } else if (!cached && record && record.media.size === file.size) {
      // First sight: trust the record. Bytes edited to the very same size while Ponds wasn't looking would be missed.
      const entry = { ...record.media, size: file.size, lastModified: file.lastModified };
      learned.push(entry);
      know(entry);
    } else {
      pending.add(path);
    }
  }
  // An unreadable file can't be hashed: it still holds the record at its path, as it was.
  for (const path of unreadable) {
    const record = recordAt.get(path);
    if (record) files.push({ path, sha256: record.media.sha256 });
  }
  await putFileEntries(learned);
  await deleteFileEntries([...cache.keys()].filter((path) => !present.has(path)));

  if (shouldStop()) return { changed: [], damaged: 0, stopped: true };

  // ── applying what's settled ──
  let open: RecordRef[] = [...records.values()].map(({ id, media }) => ({ id, path: media.path, sha256: media.sha256 }));
  const live = new Map<string, Clip>();
  const changed = new Set<string>();

  const contentOf = async (record: ClipRecord) => {
    const mirrored = mirror.get(record.id);
    return mirrored && mirrored.updatedAt === record.updatedAt ? mirrored.content : readPage(root, record.id);
  };

  /** Writes the mirror: queued clips (including ones saved during this scan) are the outbox's, not ours. */
  const commit = async (put: Clip[], gone: string[]) => {
    const queuedNow = await outboxIds();
    const toPut = put.filter((clip) => !queuedNow.has(clip.id) && !sameClip(mirror.get(clip.id), clip));
    const toDelete = gone.filter((id) => !queuedNow.has(id) && mirror.has(id));
    await putClips(toPut);
    await deleteClips(toDelete);
    for (const clip of toPut) mirror.set(clip.id, clip);
    for (const id of toDelete) mirror.delete(id);
    const ids = [...toPut.map((clip) => clip.id), ...toDelete];
    for (const id of ids) changed.add(id);
    if (ids.length) emit('event/clips', { ids });
  };

  /** Settles what can be settled with what is known, writes records that changed, and commits. */
  const apply = async () => {
    const plan: ReconcilePlan = settle(files, open, pending);
    const put: Clip[] = [];
    const claimed = new Set<string>();
    const resolved = new Set<string>();

    const keepAsIs = async (record: ClipRecord) => {
      const clip = { ...record, content: await contentOf(record) };
      live.set(clip.id, clip);
      put.push(clip);
    };
    const rewrite = async (id: string, change: (clip: ClipRecord) => void) => {
      const content = await contentOf(records.get(id)!);
      const clip = await rewriteRecord(root, id, (record) => {
        change(record);
        record.updatedAt = now;
      });
      // Changed under us: its mirror entry stays as it was.
      if (!clip) return;
      const next = { ...clip, content };
      live.set(id, next);
      put.push(next);
    };

    for (const id of plan.unchanged) {
      const record = records.get(id)!;
      claimed.add(record.media.path);
      resolved.add(id);
      await keepAsIs(record);
    }
    for (const { id, path } of plan.moved) {
      claimed.add(path);
      resolved.add(id);
      await rewrite(id, (record) => {
        record.media = { ...record.media, path };
      });
    }
    for (const { id } of plan.edited) {
      const record = records.get(id)!;
      const entry = known.get(record.media.path);
      claimed.add(record.media.path);
      resolved.add(id);
      if (!entry) await keepAsIs(record);
      else {
        await rewrite(id, (clip) => {
          clip.media = mediaOf(entry);
        });
      }
    }
    for (const { path, sha256: hash } of plan.created) {
      claimed.add(path);
      const entry = known.get(path);
      // While a record is unreadable, an unclaimed file may be its own: fixing the record restores it.
      if (!entry || reserved.has(hash) || damaged.size > 0) continue;
      const clip: Clip = {
        id: uuidv7(now),
        kind: 'file',
        createdAt: now,
        updatedAt: now,
        note: '',
        media: mediaOf(entry),
        content: '',
      };
      await writeRecord(root, clip);
      live.set(clip.id, clip);
      put.push(clip);
    }
    for (const id of plan.missing) resolved.add(id);

    files = files.filter((file) => !claimed.has(file.path));
    open = open.filter((record) => !resolved.has(record.id));
    await commit(put, plan.missing);
  };

  // Clips whose folder is gone (not hidden: hidden ones keep a record). Unreadable records keep their last entry.
  await commit([], [...mirror.keys()].filter((id) => !records.has(id) && !damaged.has(id)));
  await apply();

  // ── pass 2: hash the rest ──
  const total = pending.size;
  let done = 0;
  let batch = 0;
  let since = Date.now();
  if (total) options.onProgress?.(0, total);
  for (const path of [...pending].sort()) {
    if (shouldStop()) return { changed: [...changed], damaged: damaged.size, stopped: true };
    const { file } = stats.get(path)!;
    try {
      const entry = await describe(path, typeOf(path)!, file, decode);
      await putFileEntries([entry]); // at once, so a stopped scan doesn't hash it again
      know(entry);
    } catch (error) {
      if (!isNotFound(error)) {
        unreadable.add(path);
        const record = recordAt.get(path);
        if (record) files.push({ path, sha256: record.media.sha256 });
      }
    }
    pending.delete(path);
    done++;
    batch++;
    if (pending.size === 0 || batch >= BATCH_FILES || Date.now() - since >= BATCH_MS) {
      await apply();
      options.onProgress?.(done, total);
      batch = 0;
      since = Date.now();
    }
  }

  await pruneTrash(root, now);

  // ── display copies ──
  const referenced = new Set([...mirror.values()].map((clip) => clip.media.sha256));
  const thumbs = new Set(await thumbHashes());
  await deleteThumbs([...thumbs].filter((hash) => !referenced.has(hash)));
  const thumbed: string[] = [];
  for (const clip of live.values()) {
    if (shouldStop()) break;
    const { path, sha256: hash, size, width, height } = clip.media;
    const type = typeOf(path);
    const handle = stats.get(path)?.handle;
    if (!type || !handle || thumbs.has(hash) || !mirror.has(clip.id)) continue;
    // A video always needs one: the grid shows its poster.
    if (!isVideoType(type) && !needsDisplayCopy(type, size, width, height)) continue;
    try {
      await putThumb(hash, await makeCopy(await handle.getFile(), width, height, type));
      thumbs.add(hash);
      thumbed.push(clip.id);
    } catch (error) {
      console.warn('[ponds] no display copy for', path, error);
    }
  }
  if (thumbed.length) emit('event/clips', { ids: thumbed });
  for (const id of thumbed) changed.add(id);

  return { changed: [...changed], damaged: damaged.size, stopped: false };
}

/** Hash, pixel size and a video's length. Throws when the file can't be read; size 0×0 when it can't be decoded. */
async function describe(path: string, type: string, file: File, decode: NonNullable<ScanOptions['decode']>): Promise<FileEntry> {
  const hash = await sha256(file);
  let decoded: Awaited<ReturnType<typeof decode>> = { width: 0, height: 0 };
  try {
    decoded = await decode(file, type);
  } catch {
    // Not what its extension says after all (or one Chrome can't decode).
  }
  return { path, size: file.size, lastModified: file.lastModified, sha256: hash, ...decoded };
}

/** Removes `.ponds/trash/<deletedAtMs>-<id>` entries older than TRASH_DAYS. */
export async function pruneTrash(root: FileSystemDirectoryHandle, now = Date.now()): Promise<void> {
  for (const entry of await list(root, TRASH_DIR)) {
    const deletedAt = Number(/^(\d+)-/.exec(entry.name)?.[1]);
    if (!Number.isFinite(deletedAt) || now - deletedAt <= TRASH_DAYS * DAY) continue;
    const path = `${TRASH_DIR}/${entry.name}`;
    if (entry.kind === 'directory') await removeDir(root, path);
    else await removeFile(root, path);
  }
}
