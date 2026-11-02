import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { images, item, MemoryDirectory } from './test-helpers';
import { IMAGES, readHistory, readManifest, writeSnapshot } from './format';

vi.mock('../shared/messages', () => ({ emit: vi.fn() }));
const clone = globalThis.structuredClone;

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
  // Real Chromium structured-clones file handles. fake-indexeddb needs that special case.
  vi.stubGlobal('structuredClone', (value: any) => value?.folder instanceof MemoryDirectory
    ? { ...clone({ ...value, folder: undefined }), folder: value.folder }
    : clone(value));
  let queue = Promise.resolve<unknown>(undefined);
  vi.stubGlobal('navigator', { locks: { request: (_name: string, action: () => Promise<unknown>) => {
    const job = queue.then(action);
    queue = job.catch(() => {});
    return job;
  } } });
});

async function setup() {
  const database = await import('../shared/db');
  const service = await import('./service');
  return { ...database, ...service };
}

describe('database and backup coordination', () => {
  it('migrates an existing v1 library without removing clips', async () => {
    const { openDB } = await import('idb');
    const old = await openDB('ponds', 1, { upgrade(d) {
      const items = d.createObjectStore('items', { keyPath: 'id' });
      items.createIndex('createdAt', 'createdAt');
      items.createIndex('embeddingState', 'embedding.state');
      d.createObjectStore('images', { keyPath: 'id' });
      d.createObjectStore('vectors', { keyPath: 'id' });
    } });
    await old.put('items', item());
    old.close();
    const { db, listItems, backupStatus } = await setup();
    expect((await db()).version).toBe(2);
    expect(await listItems()).toHaveLength(1);
    expect((await backupStatus()).revision).toBe(0);
  });

  it('tracks persistent content changes but excludes derived embedding updates', async () => {
    const { addItem, updateItem, putImages, deleteItem, getImages, backupStatus } = await setup();
    await addItem(item(), images());
    expect((await backupStatus()).revision).toBe(1);
    await updateItem('clip-1', (it) => { it.embedding = { state: 'done' }; }, false);
    expect((await backupStatus()).revision).toBe(1);
    await updateItem('clip-1', (it) => { it.note = 'New note'; });
    await putImages(images());
    await deleteItem('clip-1');
    expect((await backupStatus()).revision).toBe(4);
    expect(await getImages('clip-1')).toBeUndefined();
  });

  it('automatically backs up dirty data and skips unchanged libraries', async () => {
    const { addItem, connectFolder, runBackup, backupStatus, updateItem } = await setup();
    const folder = new MemoryDirectory();
    await addItem(item(), images());
    await connectFolder(folder.handle, null);
    await runBackup();
    const first = (await backupStatus()).config!;
    expect(first.savedRevision).toBe(1);
    expect(first.error).toBeUndefined();
    const writes = folder.writes.length;
    await runBackup();
    expect(folder.writes).toHaveLength(writes);
    await updateItem('clip-1', (it) => { it.note = 'Edited'; });
    await runBackup();
    expect((await readManifest(folder.handle))!.entries[0]!.item.note).toBe('Edited');
    expect((await backupStatus()).config!.savedRevision).toBe(2);
  });

  it('resumes after permission renewal and never reports denied writes as backed up', async () => {
    const { addItem, connectFolder, runBackup, backupStatus } = await setup();
    const folder = new MemoryDirectory();
    await addItem(item(), images());
    await connectFolder(folder.handle, null);
    folder.permission = 'prompt';
    await runBackup();
    expect((await backupStatus()).config).toMatchObject({ needsPermission: true, savedRevision: -1 });
    expect(folder.files.size).toBe(0);
    folder.permission = 'granted';
    await runBackup();
    expect((await backupStatus()).config).toMatchObject({ needsPermission: false, savedRevision: 1, error: undefined });
  });

  it('restores a folder into a fresh installation and is duplicate-safe', async () => {
    const folder = new MemoryDirectory();
    const manifest = await writeSnapshot(folder.handle, { items: [item()], images: [images()], revision: 1 }, 'old-install');
    const { connectFolder, listItems, getImages, runBackup } = await setup();
    expect(await connectFolder(folder.handle, manifest)).toBe(1);
    expect(await listItems()).toHaveLength(1);
    expect((await listItems())[0]!.embedding.state).toBe('pending');
    expect(await (await getImages('clip-1'))!.crop.text()).toBe('image-bytes');
    expect(await connectFolder(folder.handle, manifest)).toBe(0);
    await runBackup();
    expect((await readManifest(folder.handle))!.writer).not.toBe('old-install');
  });

  it('keeps unrelated items and newer edits when restoring', async () => {
    const { addItem, connectFolder, listItems } = await setup();
    await addItem({ ...item('clip-1', 5000), note: 'Newer local edit' }, images());
    await addItem(item('unrelated'), images('unrelated'));
    const folder = new MemoryDirectory();
    const manifest = await writeSnapshot(folder.handle, { items: [item()], images: [images()], revision: 1 }, 'old');
    expect(await connectFolder(folder.handle, manifest)).toBe(0);
    expect(await listItems()).toHaveLength(2);
    expect((await listItems()).find((it) => it.id === 'clip-1')!.note).toBe('Newer local edit');
  });

  it('does not change the library or target folder after a damaged restore', async () => {
    const { addItem, connectFolder, backupStatus, listItems } = await setup();
    const original = new MemoryDirectory('Original');
    await connectFolder(original.handle, null);
    await addItem(item('local'), images('local'));
    const folder = new MemoryDirectory('Damaged');
    const manifest = await writeSnapshot(folder.handle, { items: [item()], images: [images()], revision: 1 }, 'old');
    folder.directories.get(IMAGES)!.files.clear();
    await expect(connectFolder(folder.handle, manifest)).rejects.toThrow();
    expect((await listItems()).map((it) => it.id)).toEqual(['local']);
    expect((await backupStatus()).config!.folder.name).toBe('Original');
  });

  it('does not overwrite a folder changed after inspection or adopted by another installation', async () => {
    const { connectFolder, runBackup, backupStatus } = await setup();
    const folder = new MemoryDirectory();
    const manifest = await writeSnapshot(folder.handle, { items: [item()], images: [images()], revision: 1 }, 'old');
    await expect(connectFolder(folder.handle, null)).rejects.toThrow('changed');
    await connectFolder(folder.handle, manifest);
    await writeSnapshot(folder.handle, { items: [item()], images: [images()], revision: 1 }, 'other-install');
    await runBackup();
    expect((await backupStatus()).config!.error).toContain('another installation');
    expect((await readManifest(folder.handle))!.writer).toBe('other-install');
  });

  it('recovers when the index committed but the status update was interrupted', async () => {
    const { addItem, connectFolder, runBackup, backupStatus, db } = await setup();
    const folder = new MemoryDirectory();
    await addItem(item(), images());
    await connectFolder(folder.handle, null);
    const config = (await backupStatus()).config!;
    await writeSnapshot(folder.handle, { items: [item()], images: [images()], revision: 1 }, config.writer);
    await (await db()).put('meta', { ...config, saving: true }, 'backup');
    await runBackup();
    expect((await backupStatus()).config).toMatchObject({ savedRevision: 1, saving: false, error: undefined });
  });

  it('restores deletion records without resurrecting deleted clips', async () => {
    const { addItem, connectFolder, listItems, getImages } = await setup();
    await addItem(item(), images());
    const folder = new MemoryDirectory();
    const deleted = { ...item('clip-1', 2000), deletedAt: 2000 };
    const manifest = await writeSnapshot(folder.handle, { items: [deleted], images: [], revision: 2 }, 'old');
    await connectFolder(folder.handle, manifest);
    expect(await listItems()).toEqual([]);
    expect(await getImages('clip-1')).toBeUndefined();
  });

  it('persists pending work across service module restarts', async () => {
    const { addItem, connectFolder } = await setup();
    const folder = new MemoryDirectory();
    await addItem(item(), images());
    await connectFolder(folder.handle, null);
    vi.resetModules();
    const { runBackup, backupStatus } = await import('./service');
    await runBackup();
    expect((await backupStatus()).config!.savedRevision).toBe(1);
    expect(await readManifest(folder.handle)).toBeTruthy();
  });

  it('lets a fresh installation continue from a retained version', async () => {
    const folder = new MemoryDirectory();
    await writeSnapshot(folder.handle, { items: [item()], images: [images()], revision: 1 }, 'old');
    const latest = await writeSnapshot(folder.handle, { items: [], images: [], revision: 2 }, 'old');
    const historical = (await readHistory(folder.handle))[0]!;
    const { connectFolder, listItems, runBackup } = await setup();
    await connectFolder(folder.handle, latest, historical);
    expect(await listItems()).toHaveLength(1);
    await runBackup();
    expect((await readManifest(folder.handle))!.entries).toHaveLength(1);
  });

  it('stops future writes without deleting existing backups', async () => {
    const { connectFolder, runBackup, disconnectFolder, backupStatus } = await setup();
    const folder = new MemoryDirectory();
    await connectFolder(folder.handle, null);
    await runBackup();
    const writes = folder.writes.length;
    await disconnectFolder();
    await runBackup(true);
    expect((await backupStatus()).config).toBeNull();
    expect(folder.writes).toHaveLength(writes);
    expect(await readManifest(folder.handle)).toBeTruthy();
  });
});
