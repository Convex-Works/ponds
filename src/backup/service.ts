import { db } from '../shared/db';
import { emit } from '../shared/messages';
import type { ItemImages } from '../shared/types';
import { readManifest, readSnapshot, writeSnapshot, type Manifest, type Snapshot } from './format';

const KEY = 'backup';
export interface BackupConfig {
  folder: FileSystemDirectoryHandle;
  writer: string;
  expectedWriter?: string;
  savedRevision: number;
  lastSaved?: number;
  error?: string;
  needsPermission?: boolean;
  saving?: boolean;
}
export interface BackupStatus { config: BackupConfig | null; revision: number }

export async function backupStatus(): Promise<BackupStatus> {
  const tx = (await db()).transaction('meta');
  const [config, revision] = await Promise.all([tx.store.get(KEY), tx.store.get('revision')]);
  return { config: config as BackupConfig | undefined ?? null, revision: Number(revision ?? 0) };
}

async function snapshot(): Promise<Snapshot> {
  const tx = (await db()).transaction(['items', 'images', 'meta']);
  const [items, images, revision] = await Promise.all([
    tx.objectStore('items').getAll(), tx.objectStore('images').getAll(), tx.objectStore('meta').get('revision'),
  ]);
  await tx.done;
  return { items, images, revision: Number(revision ?? 0) };
}

export const withBackupLock = <T>(action: () => Promise<T>) => navigator.locks.request('ponds-backup', action);

/** One atomic merge: unrelated clips and newer local changes survive. */
export async function mergeSnapshot(manifest: Manifest, images: ItemImages[]): Promise<string[]> {
  const byId = new Map(images.map((image) => [image.id, image]));
  for (const entry of manifest.entries) {
    if (entry.item.deletedAt === null && !byId.has(entry.item.id)) throw new Error('A restored clip is missing its image.');
  }
  const tx = (await db()).transaction(['items', 'images', 'vectors', 'meta'], 'readwrite');
  const changed: string[] = [];
  // Validation and filesystem IO happen before this transaction, never inside it.
  try {
    for (const entry of manifest.entries) {
      const existing = await tx.objectStore('items').get(entry.item.id);
      if (existing && existing.updatedAt >= entry.item.updatedAt) continue;
      const item = { ...entry.item, embedding: { state: 'pending' as const } };
      await tx.objectStore('items').put(item);
      await tx.objectStore('vectors').delete(item.id);
      if (item.deletedAt !== null) await tx.objectStore('images').delete(item.id);
      else await tx.objectStore('images').put(byId.get(item.id)!);
      changed.push(item.id);
    }
    if (changed.length) {
      const revision = Number(await tx.objectStore('meta').get('revision') ?? 0);
      await tx.objectStore('meta').put(revision + 1, 'revision');
    }
    await tx.done;
    return changed;
  } catch (error) {
    try { tx.abort(); } catch { /* The failed request may already have aborted it. */ }
    await tx.done.catch(() => {});
    throw error;
  }
}

/** A chosen existing backup must be restored before it becomes our write target. */
export async function connectFolder(folder: FileSystemDirectoryHandle, expected: Manifest | null, restore = expected): Promise<number> {
  return withBackupLock(async () => {
    const current = await readManifest(folder);
    if (JSON.stringify(current) !== JSON.stringify(expected)) throw new Error('The backup changed while you were reviewing it. Choose the folder again.');
    let changed: string[] = [];
    if (restore) {
      const images = await readSnapshot(folder, restore);
      changed = await mergeSnapshot(restore, images);
    }
    const config: BackupConfig = {
      folder, writer: crypto.randomUUID(), expectedWriter: current?.writer, savedRevision: -1,
    };
    await (await db()).put('meta', config, KEY);
    if (changed.length) emit('event/items', { ids: changed });
    return changed.length;
  });
}

/** Stopping backup never deletes any files on disk. */
export async function disconnectFolder(): Promise<void> {
  await withBackupLock(async () => { await (await db()).delete('meta', KEY); });
}

/** Runs in the offscreen document so closing a library tab doesn't interrupt it. */
export async function runBackup(force = false): Promise<void> {
  await withBackupLock(async () => {
    const { config, revision } = await backupStatus();
    if (!config || (!force && config.savedRevision === revision && !config.error && !config.saving)) return;
    try {
      if (await config.folder.queryPermission({ mode: 'readwrite' }) !== 'granted') {
        config.needsPermission = true;
        throw new Error('Allow access to your backup folder to resume backups.');
      }
      config.needsPermission = false;
      config.error = undefined;
      config.saving = true;
      await (await db()).put('meta', config, KEY);
      const previous = await readManifest(config.folder);
      if (previous?.writer !== config.expectedWriter && previous?.writer !== config.writer) throw new Error('This backup folder changed in another installation. Choose the folder again to continue here.');
      const captured = await snapshot();
      const manifest = await writeSnapshot(config.folder, captured, config.writer);
      config.savedRevision = captured.revision;
      config.expectedWriter = config.writer;
      config.lastSaved = manifest.savedAt;
    } catch (error) {
      config.error = error instanceof Error ? error.message : String(error);
      if (error instanceof DOMException && error.name === 'NotAllowedError') config.needsPermission = true;
      console.warn('[ponds] backup postponed', error);
    } finally {
      config.saving = false;
      await (await db()).put('meta', config, KEY);
    }
  });
}
