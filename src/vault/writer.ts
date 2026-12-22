// Ponds' own changes to the vault: writing queued clips (the outbox) and
// search vectors, editing records and moving deleted clips to the trash. Runs in the
// offscreen document only, one change at a time (see service.ts).

import { fingerprint } from '../embedding/fingerprint';
import { baseName, isVideoClip } from '../shared/clip';
import {
  allIndexEntries,
  completeOutbox,
  deleteClips,
  deleteFileEntries,
  discardOutbox,
  getClip,
  getOutbox,
  listClips,
  listOutbox,
  markVectorsWritten,
  putClips,
  putFileEntries,
  putThumb,
  updateOutbox,
} from '../shared/db';
import type { ClipPatch } from '../shared/messages';
import { emit } from '../shared/messages';
import { modelKey } from '../shared/model';
import { sha256 } from '../shared/sha256';
import type { Clip, ClipVectors, OutboxEntry } from '../shared/types';
import { videoPoster } from '../shared/video';
import { alternativePath, ClipFormatError, clipDir, EXTENSIONS, NEW_CLIPS_DIR, serializeVectors, TRASH_DIR, validPath, VIEWPORT_FILE } from './format';
import { copyDir, copyFile, dirAt, exists, isNotFound, readFile, readText, removeDir, removeFile, writeFile } from './fs';
import { currentVectors, readRecord, recordPath, vectorsPath, writePage, writeRecord, type ClipRecord } from './records';

/**
 * Writes every queued clip to the vault, oldest first, and returns their ids.
 * Stops at the first failure and throws: the failed clip stays queued (and
 * anything after it), to be tried again on the next kick.
 */
export async function flush(root: FileSystemDirectoryHandle, shouldStop: () => boolean = () => false): Promise<string[]> {
  const written: string[] = [];
  const outbox = await listOutbox();
  const queued = new Set(outbox.map((entry) => entry.id));
  /** Media paths other clips' records own: never taken over, even when the bytes match. */
  const owned = new Set((await listClips()).filter((clip) => !queued.has(clip.id)).map((clip) => clip.media.path));
  for (const entry of outbox) {
    if (shouldStop()) break;
    const path = await writeQueued(root, entry, owned);
    owned.add(path);
    written.push(entry.id);
    emit('event/clips', { ids: [entry.id] });
  }
  return written;
}

/** Writes one queued clip and returns the path its file went to. */
async function writeQueued(root: FileSystemDirectoryHandle, entry: OutboxEntry, owned: ReadonlySet<string>): Promise<string> {
  const { id } = entry;
  const wanted = validPath(entry.clip.media.path)
    ? entry.clip.media.path
    : `${NEW_CLIPS_DIR}/${id}.${EXTENSIONS[entry.media.type] ?? 'png'}`;
  const { path, existing } = await freePath(root, wanted, entry.media, entry.clip.media.sha256, owned);
  const file = existing ?? (await writeFile(root, path, entry.media));
  if (entry.viewport) await writeFile(root, `${clipDir(id)}/${VIEWPORT_FILE}`, entry.viewport);

  // The record goes last, so it never points at files that aren't there. If
  // the clip changed while we wrote (a note typed meanwhile), write it again.
  let clip = entry.clip;
  let final: Clip;
  for (;;) {
    final = { ...clip, media: { ...clip.media, path } };
    await writePage(root, id, final.content);
    await writeRecord(root, final);
    const latest = (await getOutbox(id))?.clip;
    if (!latest || JSON.stringify(latest) === JSON.stringify(clip)) break;
    clip = latest;
  }
  await putFileEntries([{ ...final.media, size: file.size, lastModified: file.lastModified }]);
  // A video's poster stays out of the folder: it becomes its display copy.
  if (isVideoClip(final)) {
    try {
      await putThumb(final.media.sha256, entry.poster ?? (await videoPoster(entry.media)));
    } catch (error) {
      console.warn('[ponds] no poster for', path, error);
    }
  }
  await completeOutbox(id, final);
  return path;
}

/**
 * `wanted`, or `wanted 2`, `wanted 3`… when taken. A file with the very same
 * bytes is reused (an earlier write of this clip was cut short), and an empty
 * one is taken over (what a failed first write leaves behind), unless another
 * clip owns that path: saving the same file twice gives two files.
 */
async function freePath(
  root: FileSystemDirectoryHandle,
  wanted: string,
  media: Blob,
  hash: string,
  owned: ReadonlySet<string>,
): Promise<{ path: string; existing?: File }> {
  for (let n = 1; ; n++) {
    const path = n === 1 ? wanted : alternativePath(wanted, n);
    if (owned.has(path)) continue;
    let file: File;
    try {
      file = await readFile(root, path);
    } catch (error) {
      if (isNotFound(error)) return { path };
      if (error instanceof DOMException && error.name === 'TypeMismatchError') continue; // a folder by that name
      throw error;
    }
    if (file.size === 0) return { path };
    if (file.size === media.size && (await sha256(file)) === hash) return { path, existing: file };
  }
}

/**
 * Writes the vectors the folder doesn't have yet. An up-to-date file from the
 * same model setup stays (another computer got there first), and so does an
 * fp16 one where this computer can only run q4.
 */
export async function saveVectors(root: FileSystemDirectoryHandle, shouldStop: () => boolean = () => false): Promise<void> {
  const unwritten = (await allIndexEntries()).filter((entry): entry is ClipVectors => entry.state === 'done' && !entry.written);
  for (const entry of unwritten) {
    if (shouldStop()) return;
    const clip = await getClip(entry.id);
    // Changed since: it's about to be indexed again.
    if (!clip || entry.fingerprint !== fingerprint(entry.model, clip)) continue;
    // Still in the outbox, or its folder was just removed: nowhere to put them.
    if (!(await exists(root, recordPath(clip.id)))) continue;
    const saved = currentVectors(clip, await readText(root, vectorsPath(clip.id)))?.model;
    if (saved !== entry.model && saved !== modelKey('fp16')) await writeFile(root, vectorsPath(clip.id), serializeVectors(entry));
    await markVectorsWritten(entry.id, entry.fingerprint);
  }
}

function applyPatch(clip: ClipRecord & { content?: string }, patch: ClipPatch, now: number): void {
  if (patch.note !== undefined) clip.note = patch.note;
  if (patch.source !== undefined) clip.source = patch.source;
  if (patch.content !== undefined && 'content' in clip) clip.content = patch.content;
  clip.updatedAt = now;
}

/**
 * Changes a clip: in the outbox when it's still queued, otherwise its record
 * in the vault (`root`; undefined when the vault can't be written right now).
 * False when there's no such clip or its record can't be parsed.
 */
export async function updateClip(root: FileSystemDirectoryHandle | undefined, id: string, patch: ClipPatch, now = Date.now()): Promise<boolean> {
  if (await updateOutbox(id, (clip) => applyPatch(clip, patch, now))) {
    emit('event/clips', { ids: [id] });
    return true;
  }
  if (!root) return false;
  let parsed;
  try {
    parsed = await readRecord(root, id);
  } catch (error) {
    if (error instanceof ClipFormatError) return false; // left alone
    throw error;
  }
  if (!parsed) return false;

  applyPatch(parsed.clip, patch, now);
  if (patch.content !== undefined) await writePage(root, id, patch.content);
  await writeRecord(root, parsed.clip, parsed.raw);

  // Hidden clips (file missing) stay out of the mirror.
  const mirrored = await getClip(id);
  if (mirrored) {
    await putClips([{ ...parsed.clip, content: patch.content ?? mirrored.content }]);
  }
  emit('event/clips', { ids: [id] });
  return true;
}

/**
 * Deletes a clip: drops it from the outbox when queued, otherwise copies its
 * media file and folder to `.ponds/trash/<now>-<id>/` and then removes them. If
 * copying fails, nothing is removed.
 */
export async function removeClip(root: FileSystemDirectoryHandle | undefined, id: string, now = Date.now()): Promise<boolean> {
  const queued = await getOutbox(id);
  if (queued) {
    await discardOutbox(id);
    if (root) await removePartialWrite(root, queued).catch((error) => console.warn('[ponds] could not tidy a cut-short write', error));
    emit('event/clips', { ids: [id] });
    return true;
  }
  if (!root) return false;

  const mirrored = await getClip(id);
  let path = mirrored?.media.path;
  try {
    path = (await readRecord(root, id))?.clip.media.path ?? path;
  } catch (error) {
    if (!(error instanceof ClipFormatError)) throw error; // an unreadable record still goes to the trash
  }
  const hasFolder = await dirAt(root, clipDir(id)).then(() => true, (error) => {
    if (isNotFound(error)) return false;
    throw error;
  });
  if (!mirrored && !hasFolder) return false;

  const trash = `${TRASH_DIR}/${now}-${id}`;
  let trashed: string | undefined;
  if (path) {
    try {
      await copyFile(root, path, `${trash}/${baseName(path)}`);
      trashed = path;
    } catch (error) {
      if (!isNotFound(error)) throw error; // already gone: nothing to keep
    }
  }
  if (hasFolder) await copyDir(root, clipDir(id), `${trash}/clip`);
  if (trashed) await removeFile(root, trashed);
  await removeDir(root, clipDir(id));
  await deleteClips([id]);
  if (trashed) await deleteFileEntries([trashed]);
  emit('event/clips', { ids: [id] });
  return true;
}

/**
 * A queued clip deleted after a write of it was cut short: remove what that
 * write left (its folder, and its file if no other clip owns those bytes at
 * that path), so the next scan doesn't bring it back as a new clip.
 */
async function removePartialWrite(root: FileSystemDirectoryHandle, entry: OutboxEntry): Promise<void> {
  await removeDir(root, clipDir(entry.id));
  const path = entry.clip.media.path;
  if (!validPath(path) || (await listClips()).some((clip) => clip.media.path === path)) return;
  let file: File;
  try {
    file = await readFile(root, path);
  } catch (error) {
    if (isNotFound(error)) return;
    throw error;
  }
  if (file.size === entry.media.size && (await sha256(file)) === entry.clip.media.sha256) await removeFile(root, path);
}
