import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { fingerprint } from '../embedding/fingerprint';
import { EMBEDDING_DIM } from '../shared/model';
import { clip, fakeDecode, fakeDisplayCopy, imageBytes, MemoryDirectory, outboxEntry, videoBytes } from './test-helpers';

vi.mock('../shared/messages', () => ({ emit: vi.fn() }));
vi.mock('../embedding/queue', () => ({ kickQueue: vi.fn(), onProgress: vi.fn(() => () => {}) }));

const clone = globalThis.structuredClone;
let vault: MemoryDirectory;

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
  // Chromium structured-clones directory handles; fake-indexeddb needs that special case.
  vi.stubGlobal('structuredClone', (value: any) =>
    value?.handle instanceof MemoryDirectory ? { ...clone({ ...value, handle: undefined }), handle: value.handle } : clone(value));
  vault = new MemoryDirectory('Moodboard');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function load({ configured = true } = {}) {
  const db = await import('../shared/db');
  const service = await import('./service');
  const { emit } = await import('../shared/messages');
  const queue = await import('../embedding/queue');
  vi.mocked(emit).mockClear();
  const setVaultConfig = () => db.setVaultConfig({ handle: vault.handle, name: 'Moodboard', connectedAt: 1 });
  if (configured) await setVaultConfig();
  const start = () => {
    service.startVault({ decode: fakeDecode });
    return service.whenIdle();
  };
  return { ...db, ...service, start, setVaultConfig, emit: vi.mocked(emit), kickQueue: vi.mocked(queue.kickQueue) };
}

describe('vault service', () => {
  it('is `none` before a folder is chosen', async () => {
    const { vaultStatus } = await load({ configured: false });
    expect(await vaultStatus()).toEqual({ state: 'none', queued: 0, damaged: 0, indexing: null });
  });

  it('opens a folder: marks it as a vault, drops old caches, then syncs', async () => {
    const { start, setVaultConfig, openVault, whenIdle, putClips, queueClip, listClips, emit, kickQueue } = await load({ configured: false });
    await start();
    await setVaultConfig();
    await putClips([clip({ id: 'from-old-folder' })]);
    await queueClip(await outboxEntry({ id: 'queued' }));
    vault.put('photo.png', imageBytes());

    const status = await openVault();
    expect(status).toMatchObject({ state: 'ready', name: 'Moodboard' });
    expect(await vault.json('.ponds/vault.json')).toMatchObject({ format: 'ponds.vault', version: 1 });
    expect(emit).toHaveBeenCalledWith('event/clips', { ids: ['from-old-folder'] });

    await whenIdle();
    const clips = await listClips();
    expect(clips.map((c) => c.kind).sort()).toEqual(['element', 'file']);
    expect(clips.find((c) => c.id === 'queued')?.media.path).toBe('Clips/2026-11-03 Pricing.png');
    expect(kickQueue).toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith('event/indexing', { progress: { phase: 'scanning', done: 1, total: 1 } });
    expect(emit).toHaveBeenLastCalledWith('event/indexing', { progress: null });
  });

  it('leaves a vault.json it doesn’t understand as it is', async () => {
    const { openVault } = await load();
    vault.put('.ponds/vault.json', '{"format":"ponds.vault","version":9}');
    expect((await openVault()).state).toBe('ready');
    expect(await vault.text('.ponds/vault.json')).toBe('{"format":"ponds.vault","version":9}');
  });

  it('writes queued clips and scans on start', async () => {
    const { start, outboxSize, vaultStatus } = await load();
    const { queueClip } = await import('../shared/db');
    await queueClip(await outboxEntry({ id: 'q1' }));
    await start();
    expect(await outboxSize()).toBe(0);
    expect(vault.get('.ponds/clips/q1/clip.json')).toBeDefined();
    expect(await vaultStatus()).toMatchObject({ state: 'ready', queued: 0 });
  });

  it('is `locked` without permission: keeps the outbox, still edits queued clips', async () => {
    const { start, queueClip, vaultStatus, updateClip, deleteClip, getOutbox } = await load();
    vault.permission = 'prompt';
    await queueClip(await outboxEntry({ id: 'q1' }));
    await start();
    expect(await vaultStatus()).toMatchObject({ state: 'locked', name: 'Moodboard', queued: 1 });
    expect(vault.writes).toEqual([]);
    expect(await updateClip('q1', { note: 'offline note' })).toBe(true);
    expect((await getOutbox('q1'))?.clip.note).toBe('offline note');
    expect(await updateClip('c-in-vault', { note: 'x' })).toBe(false);
    expect(await deleteClip('q1')).toBe(true);
  });

  it('is `unavailable` when the folder can’t be read', async () => {
    const { vaultStatus } = await load();
    vault.entries = async function* () {
      throw new DOMException('A requested file or directory could not be found', 'NotFoundError');
    };
    expect(await vaultStatus()).toMatchObject({ state: 'unavailable', error: expect.stringContaining('could not be found') });
  });

  it('reports no reading progress for a routine scan that hashes nothing', async () => {
    const { start, emit, kickVault, whenIdle } = await load();
    vault.put('a.png', imageBytes());
    await start();
    emit.mockClear();
    kickVault();
    await whenIdle();
    expect(emit.mock.calls.filter(([type]) => type === 'event/indexing')).toEqual([]);
  });

  it('clears the unreadable count before the next video poster is ready', async () => {
    const { startVault, kickVault, whenIdle, vaultStatus, emit } = await load();
    const path = '.ponds/clips/broken/clip.json';
    vault.put(path, '{}');
    const displayCopy = vi.fn(fakeDisplayCopy);
    startVault({ decode: fakeDecode, displayCopy });
    await whenIdle();
    expect((await vaultStatus()).damaged).toBe(1);

    emit.mockClear();
    vault.put(path, '');
    vault.put('movie.mp4', videoBytes());
    kickVault();
    await whenIdle();
    expect(emit).toHaveBeenCalledWith('event/vault', { status: expect.objectContaining({ damaged: 0 }) });
    expect(emit.mock.invocationCallOrder[emit.mock.calls.findIndex(([type]) => type === 'event/vault')])
      .toBeLessThan(displayCopy.mock.invocationCallOrder[0]!);
  });

  it('writes vectors when indexing ends, and those left by a locked folder on the next sync', async () => {
    const { start, whenIdle, kickVault, queueClip, getClip, putIndexEntry } = await load();
    await queueClip(await outboxEntry({ id: 'c1' }));
    await start();
    const { onProgress } = await import('../embedding/queue');
    const ended = () => vi.mocked(onProgress).mock.calls[0]![0](null);
    const index = async () => {
      const c = (await getClip('c1'))!;
      const axis = new Float32Array(EMBEDDING_DIM).fill(1, 0, 1);
      await putIndexEntry({ id: 'c1', fingerprint: fingerprint('model', c), state: 'done', model: 'model', visual: axis, meaning: axis });
    };
    const file = '.ponds/clips/c1/vectors.json';

    await index();
    ended();
    await whenIdle();
    expect(await vault.json(file)).toMatchObject({ format: 'ponds.vectors', id: 'c1', model: 'model' });

    vault.delete(file);
    await index();
    vault.permission = 'prompt';
    ended();
    await whenIdle();
    expect(vault.get(file)).toBeUndefined();
    vault.permission = 'granted';
    kickVault();
    await whenIdle();
    expect(vault.get(file)).toBeDefined();
  });

  it('reports status changes to pages', async () => {
    const { start, emit } = await load();
    await start();
    expect(emit).toHaveBeenCalledWith('event/vault', { status: expect.objectContaining({ state: 'ready' }) });
    const count = emit.mock.calls.filter(([type]) => type === 'event/vault').length;
    await start(); // nothing changed
    expect(emit.mock.calls.filter(([type]) => type === 'event/vault').length).toBe(count);
  });

  it('updates and deletes vault clips, even while a sync is running', async () => {
    const { start, kickVault, updateClip, deleteClip, whenIdle, listClips } = await load();
    vault.put('a.png', imageBytes(10, 10, 'a'));
    vault.put('b.png', imageBytes(10, 10, 'b'));
    await start();
    const [first, second] = await listClips();
    kickVault();
    const updated = updateClip(first!.id, { note: 'Edited' });
    const deleted = deleteClip(second!.id);
    expect(await updated).toBe(true);
    expect(await deleted).toBe(true);
    await whenIdle();
    const clips = await listClips();
    expect(clips.map((c) => [c.id, c.note])).toEqual([[first!.id, 'Edited']]);
  });

  it('watches the folder and syncs after changes settle', async () => {
    const observe = vi.fn(async () => {});
    let report: (records: { type: string }[]) => void = () => {};
    vi.stubGlobal('FileSystemObserver', class {
      constructor(callback: typeof report) {
        report = callback;
      }
      observe = observe;
      disconnect() {}
    });
    const { start, whenIdle, listClips } = await load();
    await start();
    expect(observe).toHaveBeenCalledWith(vault.handle, { recursive: true });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vault.put('new.png', imageBytes(5, 5, 'new'));
    report([{ type: 'appeared' }]);
    report([{ type: 'modified' }]);
    vi.advanceTimersByTime(1500);
    vi.useRealTimers();
    await whenIdle();
    expect((await listClips()).map((c) => c.media.path)).toEqual(['new.png']);
  });
});
