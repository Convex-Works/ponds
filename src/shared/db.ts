// IndexedDB access, shared by the background worker, the offscreen document
// and extension pages (they all share the extension's origin).
//
// Everything here is a cache of the vault folder (docs/vault.md) and can be
// rebuilt from it, except the outbox: clips saved while the folder couldn't
// be written, waiting to go there.

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Clip, FileEntry, IndexEntry, OutboxEntry, VaultConfig } from './types';

interface PondsDB extends DBSchema {
  meta: { key: string; value: unknown };
  /** Mirror of every live clip in the vault, plus the outbox's clips. */
  clips: { key: string; value: Clip; indexes: { createdAt: number } };
  /** Scan cache for media files, by vault path. */
  files: { key: string; value: FileEntry };
  /** Display copies of large or unusual images, and video posters, by SHA-256. */
  thumbs: { key: string; value: { sha256: string; blob: Blob } };
  /** Search vectors (or failures) per clip id; vectors not in the vault yet have no `written`. */
  index: { key: string; value: IndexEntry };
  outbox: { key: string; value: OutboxEntry };
}

const DB_NAME = 'ponds-cache';
const DB_VERSION = 2;
const VAULT_KEY = 'vault';

let opening: Promise<IDBPDatabase<PondsDB>> | undefined;

export function db(): Promise<IDBPDatabase<PondsDB>> {
  opening ??= openDB<PondsDB>(DB_NAME, DB_VERSION, {
    async upgrade(database, oldVersion, _newVersion, tx) {
      if (oldVersion === 1) {
        // Ponds 0.1.0 called a clip's media its image. Clips still queued exist nowhere else.
        const renamed = ({ image, imageUrl, ...clip }: any): Clip =>
          image ? { ...clip, media: image, ...(imageUrl === undefined ? {} : { mediaUrl: imageUrl }) } : clip;
        const clips = tx.objectStore('clips');
        for (const clip of await clips.getAll()) await clips.put(renamed(clip));
        const outbox = tx.objectStore('outbox');
        for (const { image, ...entry } of (await outbox.getAll()) as any[]) {
          await outbox.put({ ...entry, clip: renamed(entry.clip), media: image ?? entry.media });
        }
        return;
      }
      database.createObjectStore('meta');
      const clips = database.createObjectStore('clips', { keyPath: 'id' });
      clips.createIndex('createdAt', 'createdAt');
      database.createObjectStore('files', { keyPath: 'path' });
      database.createObjectStore('thumbs', { keyPath: 'sha256' });
      database.createObjectStore('index', { keyPath: 'id' });
      database.createObjectStore('outbox', { keyPath: 'id' });
    },
  });
  return opening;
}

// ── vault config ──

export async function getVaultConfig(): Promise<VaultConfig | undefined> {
  return (await (await db()).get('meta', VAULT_KEY)) as VaultConfig | undefined;
}

export async function setVaultConfig(config: VaultConfig): Promise<void> {
  await (await db()).put('meta', config, VAULT_KEY);
}

/** Drops every cache built from the vault (not the outbox, which still has to be written). */
export async function clearVaultCaches(): Promise<void> {
  const tx = (await db()).transaction(['clips', 'files', 'thumbs', 'index', 'outbox'], 'readwrite');
  const queued = new Set((await tx.objectStore('outbox').getAllKeys()) as string[]);
  const clips = tx.objectStore('clips');
  for (let cursor = await clips.openCursor(); cursor; cursor = await cursor.continue()) {
    if (!queued.has(cursor.value.id)) await cursor.delete();
  }
  await Promise.all([tx.objectStore('files').clear(), tx.objectStore('thumbs').clear(), tx.objectStore('index').clear(), tx.done]);
}

// ── clips (mirror) ──

export async function getClip(id: string): Promise<Clip | undefined> {
  return (await db()).get('clips', id);
}

/** All clips, newest first. */
export async function listClips(): Promise<Clip[]> {
  return (await (await db()).getAllFromIndex('clips', 'createdAt')).reverse();
}

export async function putClips(clips: Clip[]): Promise<void> {
  if (!clips.length) return;
  const tx = (await db()).transaction('clips', 'readwrite');
  await Promise.all([...clips.map((clip) => tx.store.put(clip)), tx.done]);
}

/** Removes clips from the mirror and their index entries. */
export async function deleteClips(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const tx = (await db()).transaction(['clips', 'index'], 'readwrite');
  await Promise.all([
    ...ids.flatMap((id) => [tx.objectStore('clips').delete(id), tx.objectStore('index').delete(id)]),
    tx.done,
  ]);
}

// ── outbox ──

/** Saves a new clip: queued for the vault and shown in the library at once, in one transaction. */
export async function queueClip(entry: OutboxEntry): Promise<void> {
  const tx = (await db()).transaction(['outbox', 'clips'], 'readwrite');
  await Promise.all([tx.objectStore('outbox').put(entry), tx.objectStore('clips').put(entry.clip), tx.done]);
}

export async function getOutbox(id: string): Promise<OutboxEntry | undefined> {
  return (await db()).get('outbox', id);
}

/** Oldest first. */
export async function listOutbox(): Promise<OutboxEntry[]> {
  return (await (await db()).getAll('outbox')).sort((a, b) => a.queuedAt - b.queuedAt);
}

/**
 * Changes a queued clip (outbox and mirror together). Returns the updated
 * clip, or undefined when it is no longer queued (already written to the vault).
 */
export async function updateOutbox(id: string, change: (clip: Clip) => void): Promise<Clip | undefined> {
  const tx = (await db()).transaction(['outbox', 'clips'], 'readwrite');
  const entry = await tx.objectStore('outbox').get(id);
  if (!entry) {
    await tx.done;
    return undefined;
  }
  change(entry.clip);
  await Promise.all([tx.objectStore('outbox').put(entry), tx.objectStore('clips').put(entry.clip), tx.done]);
  return entry.clip;
}

/** Called once a queued clip is in the vault; `clip` is what was written (its final path). */
export async function completeOutbox(id: string, clip: Clip): Promise<void> {
  const tx = (await db()).transaction(['outbox', 'clips'], 'readwrite');
  await Promise.all([tx.objectStore('outbox').delete(id), tx.objectStore('clips').put(clip), tx.done]);
}

/** Drops a queued clip that will never be written (deleted before it reached the vault). */
export async function discardOutbox(id: string): Promise<void> {
  const tx = (await db()).transaction(['outbox', 'clips', 'index'], 'readwrite');
  await Promise.all([
    tx.objectStore('outbox').delete(id),
    tx.objectStore('clips').delete(id),
    tx.objectStore('index').delete(id),
    tx.done,
  ]);
}

/** Ids of the clips still queued. */
export async function outboxIds(): Promise<Set<string>> {
  return new Set((await (await db()).getAllKeys('outbox')) as string[]);
}

export async function outboxSize(): Promise<number> {
  return (await db()).count('outbox');
}

// ── files (scan cache) ──

export async function allFileEntries(): Promise<FileEntry[]> {
  return (await db()).getAll('files');
}

export async function putFileEntries(entries: FileEntry[]): Promise<void> {
  if (!entries.length) return;
  const tx = (await db()).transaction('files', 'readwrite');
  await Promise.all([...entries.map((entry) => tx.store.put(entry)), tx.done]);
}

export async function deleteFileEntries(paths: string[]): Promise<void> {
  if (!paths.length) return;
  const tx = (await db()).transaction('files', 'readwrite');
  await Promise.all([...paths.map((path) => tx.store.delete(path)), tx.done]);
}

// ── thumbs (display copies) ──

export async function getThumb(sha256: string): Promise<Blob | undefined> {
  return (await (await db()).get('thumbs', sha256))?.blob;
}

export async function putThumb(sha256: string, blob: Blob): Promise<void> {
  await (await db()).put('thumbs', { sha256, blob });
}

export async function thumbHashes(): Promise<string[]> {
  return (await (await db()).getAllKeys('thumbs')) as string[];
}

export async function deleteThumbs(hashes: string[]): Promise<void> {
  if (!hashes.length) return;
  const tx = (await db()).transaction('thumbs', 'readwrite');
  await Promise.all([...hashes.map((hash) => tx.store.delete(hash)), tx.done]);
}

// ── index (vectors) ──

export async function getIndexEntry(id: string): Promise<IndexEntry | undefined> {
  return (await db()).get('index', id);
}

export async function putIndexEntry(entry: IndexEntry): Promise<void> {
  await (await db()).put('index', entry);
}

/** Notes that the vault has the clip's vectors, unless they were replaced meanwhile. */
export async function markVectorsWritten(id: string, fingerprint: string): Promise<void> {
  const tx = (await db()).transaction('index', 'readwrite');
  const entry = await tx.store.get(id);
  if (entry?.state === 'done' && entry.fingerprint === fingerprint) await tx.store.put({ ...entry, written: true });
  await tx.done;
}

export async function allIndexEntries(): Promise<IndexEntry[]> {
  return (await db()).getAll('index');
}
