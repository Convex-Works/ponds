import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { fingerprint } from '../embedding/fingerprint';
import { EMBEDDING_DIM, modelKey } from '../shared/model';
import type { Clip, ClipVectors } from '../shared/types';
import { parseVectors, serializeClip, serializeVectors } from './format';
import { fakeDecode, fakeDisplayCopy, imageBytes, MemoryDirectory, outboxEntry, videoBytes } from './test-helpers';

vi.mock('../shared/messages', () => ({ emit: vi.fn() }));

const NOW = Date.parse('2026-11-03T10:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const PATH = 'Clips/2026-11-03 Pricing.png';

let vault: MemoryDirectory;

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vault = new MemoryDirectory();
});

async function load() {
  const db = await import('../shared/db');
  const writer = await import('./writer');
  const { scan } = await import('./scan');
  const { emit } = await import('../shared/messages');
  vi.mocked(emit).mockClear();
  const rescan = (now = NOW) => scan(vault.handle, { decode: fakeDecode, displayCopy: fakeDisplayCopy, now: () => now });
  return { ...db, ...writer, rescan, emit: vi.mocked(emit) };
}

/** A clip written to the vault by flushing it from the outbox. */
async function written(id = 'c1', extra: Partial<Parameters<typeof outboxEntry>[0]> = {}) {
  const { queueClip, flush } = await load();
  const entry = await outboxEntry({ id, ...extra });
  await queueClip(entry);
  await flush(vault.handle);
  return entry;
}

describe('flush', () => {
  it('writes the image, viewport, page text and, last, the record', async () => {
    const { queueClip, flush, getClip, outboxSize, allFileEntries, emit } = await load();
    const viewport = new Blob(['viewport'], { type: 'image/webp' });
    const entry = await outboxEntry({ id: 'c1', content: '# Pricing' }, undefined, { viewport });
    await queueClip(entry);
    expect(await flush(vault.handle)).toEqual(['c1']);

    expect(vault.writes).toEqual([PATH, '.ponds/clips/c1/viewport.webp', '.ponds/clips/c1/page.md', '.ponds/clips/c1/clip.json']);
    expect(await vault.text(PATH)).toBe(await entry.media.text());
    expect(await vault.text('.ponds/clips/c1/page.md')).toBe('# Pricing');
    const json = await vault.json('.ponds/clips/c1/clip.json');
    expect(json).toMatchObject({ format: 'ponds.clip', id: 'c1', kind: 'element', note: 'A note', media: { path: PATH } });
    expect(json.content).toBeUndefined();
    expect(await outboxSize()).toBe(0);
    expect(await getClip('c1')).toEqual(entry.clip);
    expect((await allFileEntries()).map((e) => e.path)).toEqual([PATH]);
    expect(emit).toHaveBeenCalledWith('event/clips', { ids: ['c1'] });
  });

  it('keeps a video’s poster out of the folder, as its display copy', async () => {
    const { queueClip, flush, getThumb, allFileEntries, rescan } = await load();
    const poster = new Blob(['poster'], { type: 'image/webp' });
    const entry = await outboxEntry({ id: 'v1', kind: 'video', path: 'Clips/2026-11-03 Reel.mp4' }, videoBytes(720, 1280, 6), { poster });
    await queueClip(entry);
    await flush(vault.handle);

    expect(vault.writes).toEqual(['Clips/2026-11-03 Reel.mp4', '.ponds/clips/v1/clip.json']);
    expect((await vault.json('.ponds/clips/v1/clip.json')).media).toMatchObject({ duration: 6 });
    expect(await getThumb(entry.clip.media.sha256)).toEqual(poster);
    expect((await allFileEntries())[0]).toMatchObject({ duration: 6 });
    const writes = vault.writes.length;
    await rescan();
    expect(vault.writes.length).toBe(writes);
    expect(await getThumb(entry.clip.media.sha256)).toEqual(poster);
  });

  it('writes no page.md without page text, and a later scan changes nothing', async () => {
    const { rescan } = await load();
    await written();
    expect(vault.get('.ponds/clips/c1/page.md')).toBeUndefined();
    const writes = vault.writes.length;
    expect(await rescan()).toEqual({ changed: [], damaged: 0, stopped: false });
    expect(vault.writes.length).toBe(writes);
  });

  it('gives the same image saved twice its own file', async () => {
    const { queueClip, flush, getClip, rescan, listClips } = await load();
    const bytes = imageBytes(100, 80, 'same');
    await queueClip(await outboxEntry({ id: 'c1' }, bytes));
    await flush(vault.handle);
    await queueClip(await outboxEntry({ id: 'c2' }, bytes));
    await flush(vault.handle);
    expect((await getClip('c1'))!.media.path).toBe(PATH);
    expect((await getClip('c2'))!.media.path).toBe('Clips/2026-11-03 Pricing 2.png');
    await rescan();
    expect((await listClips()).map((c) => c.id).sort()).toEqual(['c1', 'c2']);
  });

  it('picks a free name when the path is taken', async () => {
    const { queueClip, flush, getClip } = await load();
    vault.put(PATH, 'someone else’s file');
    vault.put('Clips/2026-11-03 Pricing 2.png/inside.txt', 'a folder by that name');
    await queueClip(await outboxEntry({ id: 'c1' }));
    await flush(vault.handle);
    expect(await vault.text(PATH)).toBe('someone else’s file');
    expect((await getClip('c1'))?.media.path).toBe('Clips/2026-11-03 Pricing 3.png');
    expect((await vault.json('.ponds/clips/c1/clip.json')).media.path).toBe('Clips/2026-11-03 Pricing 3.png');
  });

  it('writes clips oldest first, each getting its own name', async () => {
    const { queueClip, flush, listClips } = await load();
    await queueClip(await outboxEntry({ id: 'b', createdAt: 2 }, imageBytes(1, 1, 'b')));
    await queueClip(await outboxEntry({ id: 'a', createdAt: 1 }, imageBytes(1, 1, 'a')));
    expect(await flush(vault.handle)).toEqual(['a', 'b']);
    expect((await listClips()).map((c) => [c.id, c.media.path])).toEqual([
      ['b', 'Clips/2026-11-03 Pricing 2.png'],
      ['a', PATH],
    ]);
  });

  it('reuses its own image after a write that was cut short', async () => {
    const { queueClip, flush, getClip } = await load();
    const entry = await outboxEntry({ id: 'c1' });
    vault.put(PATH, entry.media);
    await queueClip(entry);
    await flush(vault.handle);
    expect((await getClip('c1'))?.media.path).toBe(PATH);
    expect(vault.paths().filter((p) => p.startsWith('Clips/'))).toEqual([PATH]);
  });

  it('leaves the clip queued when a write fails, and finishes on the next try', async () => {
    const { queueClip, flush, getOutbox, getClip } = await load();
    const entry = await outboxEntry({ id: 'c1' });
    await queueClip(entry);
    vault.shared.failWrites.add('.ponds/clips/c1/clip.json');
    await expect(flush(vault.handle)).rejects.toThrow('Disk full');
    expect(await getOutbox('c1')).toBeDefined();
    // Like Chrome, creating the file left it empty; an empty record is no record.
    expect(vault.get('.ponds/clips/c1/clip.json')?.size).toBe(0);

    vault.shared.failWrites.clear();
    await flush(vault.handle);
    expect(await getOutbox('c1')).toBeUndefined();
    expect((await getClip('c1'))?.media.path).toBe(PATH); // not "Pricing 2": the half-written image was its own
  });

  it('takes over the empty file a failed image write leaves', async () => {
    const { queueClip, flush, getClip } = await load();
    await queueClip(await outboxEntry({ id: 'c1' }));
    vault.shared.failWrites.add(PATH);
    await expect(flush(vault.handle)).rejects.toThrow();
    expect(vault.get(PATH)?.size).toBe(0);
    vault.shared.failWrites.clear();
    await flush(vault.handle);
    expect((await getClip('c1'))?.media.path).toBe(PATH);
  });

  it('stops before the next clip when asked to', async () => {
    const { queueClip, flush, outboxSize } = await load();
    await queueClip(await outboxEntry({ id: 'a' }));
    expect(await flush(vault.handle, () => true)).toEqual([]);
    expect(await outboxSize()).toBe(1);
  });
});

describe('updateClip', () => {
  it('changes a queued clip in the outbox, without the vault', async () => {
    const { queueClip, updateClip, getOutbox, getClip } = await load();
    await queueClip(await outboxEntry({ id: 'q1' }));
    expect(await updateClip(undefined, 'q1', { note: 'Typed later', content: 'text' }, NOW)).toBe(true);
    expect((await getOutbox('q1'))?.clip).toMatchObject({ note: 'Typed later', content: 'text', updatedAt: NOW });
    expect(await getClip('q1')).toMatchObject({ note: 'Typed later' });
  });

  it('rewrites the record, keeping unknown fields, and writes or removes page.md', async () => {
    const { updateClip, getClip } = await load();
    await written();
    const path = '.ponds/clips/c1/clip.json';
    const json = await vault.json(path);
    vault.put(path, JSON.stringify({ ...json, comments: [{ text: 'hi' }] }));

    const source = { url: 'https://example.com', title: 'Example', domain: 'example.com' };
    expect(await updateClip(vault.handle, 'c1', { note: 'New note', source, content: '# Page' }, NOW)).toBe(true);
    expect(await vault.json(path)).toMatchObject({ note: 'New note', source, updated: new Date(NOW).toISOString(), comments: [{ text: 'hi' }] });
    expect(await vault.text('.ponds/clips/c1/page.md')).toBe('# Page');
    expect(await getClip('c1')).toMatchObject({ note: 'New note', content: '# Page', updatedAt: NOW });

    await updateClip(vault.handle, 'c1', { content: '' }, NOW + 1);
    expect(vault.get('.ponds/clips/c1/page.md')).toBeUndefined();
    expect((await getClip('c1'))?.content).toBe('');
  });

  it('refuses unknown clips and damaged records, leaving them as they are', async () => {
    const { updateClip } = await load();
    expect(await updateClip(vault.handle, 'nope', { note: 'x' })).toBe(false);
    vault.put('.ponds/clips/c1/clip.json', '{ broken');
    expect(await updateClip(vault.handle, 'c1', { note: 'x' })).toBe(false);
    expect(await vault.text('.ponds/clips/c1/clip.json')).toBe('{ broken');
    expect(await updateClip(undefined, 'c1', { note: 'x' })).toBe(false);
  });

  it('keeps a hidden clip out of the mirror', async () => {
    const { updateClip, getClip, rescan } = await load();
    await written();
    vault.delete(PATH);
    await rescan();
    expect(await updateClip(vault.handle, 'c1', { note: 'Still editable' })).toBe(true);
    expect(await getClip('c1')).toBeUndefined();
    expect((await vault.json('.ponds/clips/c1/clip.json')).note).toBe('Still editable');
  });
});

describe('removeClip', () => {
  it('tidies what a cut-short write left when a queued clip is deleted', async () => {
    const { queueClip, removeClip, rescan, listClips } = await load();
    const entry = await outboxEntry({ id: 'c1' }, undefined, { viewport: new Blob(['viewport']) });
    await queueClip(entry);
    // The image and viewport made it; the record didn't.
    vault.put(PATH, entry.media);
    vault.put('.ponds/clips/c1/viewport.webp', 'viewport');
    expect(await removeClip(vault.handle, 'c1')).toBe(true);
    expect(vault.get(PATH)).toBeUndefined();
    expect(vault.get('.ponds/clips/c1/viewport.webp')).toBeUndefined();
    await rescan();
    expect(await listClips()).toEqual([]);
  });

  it('moves the image and the clip folder to the trash', async () => {
    const { removeClip, getClip, allFileEntries, rescan } = await load();
    await written('c1', { content: '# Page' });
    expect(await removeClip(vault.handle, 'c1', NOW)).toBe(true);
    const trash = `.ponds/trash/${NOW}-c1`;
    expect(vault.paths()).toEqual([
      `${trash}/2026-11-03 Pricing.png`,
      `${trash}/clip/clip.json`,
      `${trash}/clip/page.md`,
    ]);
    expect(await getClip('c1')).toBeUndefined();
    expect(await allFileEntries()).toEqual([]);
    // Trashed files are hidden from scans, so nothing comes back.
    expect((await rescan()).changed).toEqual([]);
  });

  it('drops a queued clip from the outbox', async () => {
    const { queueClip, removeClip, getOutbox, getClip } = await load();
    await queueClip(await outboxEntry({ id: 'q1' }));
    expect(await removeClip(undefined, 'q1')).toBe(true);
    expect(await getOutbox('q1')).toBeUndefined();
    expect(await getClip('q1')).toBeUndefined();
  });

  it('removes nothing when copying to the trash fails', async () => {
    const { removeClip, getClip } = await load();
    await written();
    vault.shared.failWrites.add(`.ponds/trash/${NOW}-c1/clip/clip.json`);
    await expect(removeClip(vault.handle, 'c1', NOW)).rejects.toThrow();
    expect(vault.get(PATH)).toBeDefined();
    expect(vault.get('.ponds/clips/c1/clip.json')).toBeDefined();
    expect(await getClip('c1')).toBeDefined();
  });

  it('trashes a clip whose image is already gone', async () => {
    const { removeClip } = await load();
    await written();
    vault.delete(PATH);
    expect(await removeClip(vault.handle, 'c1', NOW)).toBe(true);
    expect(vault.paths()).toEqual([`.ponds/trash/${NOW}-c1/clip/clip.json`]);
  });

  it('is false for a clip that doesn’t exist', async () => {
    const { removeClip } = await load();
    expect(await removeClip(vault.handle, 'nope')).toBe(false);
  });

  it('trash is pruned by the scan after 30 days', async () => {
    const { removeClip, rescan } = await load();
    await written();
    await removeClip(vault.handle, 'c1', NOW);
    await rescan(NOW + 29 * DAY);
    expect(vault.paths()).toHaveLength(2);
    await rescan(NOW + 31 * DAY);
    expect(vault.paths()).toEqual([]);
  });
});

describe('records written by Ponds', () => {
  it('round-trip through serializeClip', async () => {
    const entry = await written();
    const { content: _, ...record } = entry.clip;
    expect(await vault.text('.ponds/clips/c1/clip.json')).toBe(serializeClip(record));
  });
});

describe('saveVectors', () => {
  const FILE = '.ponds/clips/c1/vectors.json';

  function vectors(clip: Clip, model = modelKey('fp16'), at = 0): ClipVectors {
    const axis = new Float32Array(EMBEDDING_DIM);
    axis[at] = 1;
    return { id: clip.id, fingerprint: fingerprint(model, clip), state: 'done', model, visual: axis, meaning: axis };
  }

  async function indexed(model?: string) {
    await written();
    const all = await load();
    const clip = (await all.getClip('c1'))!;
    const entry = vectors(clip, model);
    await all.putIndexEntry(entry);
    vault.writes.length = 0;
    return { ...all, clip, entry };
  }

  it('writes vectors once, and again after the clip changed', async () => {
    const { saveVectors, updateClip, getClip, getIndexEntry, putIndexEntry, entry } = await indexed();
    await saveVectors(vault.handle);
    expect(parseVectors((await vault.text(FILE))!)).toEqual(entry);
    expect(await getIndexEntry('c1')).toEqual({ ...entry, written: true });
    await saveVectors(vault.handle);
    expect(vault.writes).toEqual([FILE]);

    await updateClip(vault.handle, 'c1', { note: 'New note' }, NOW);
    const next = vectors((await getClip('c1'))!, undefined, 1);
    await putIndexEntry(next);
    await saveVectors(vault.handle);
    expect(parseVectors((await vault.text(FILE))!)).toEqual(next);
  });

  it('doesn’t write vectors of a clip that changed since', async () => {
    const { saveVectors, updateClip, getIndexEntry } = await indexed();
    await updateClip(vault.handle, 'c1', { note: 'New note' }, NOW);
    await saveVectors(vault.handle);
    expect(vault.get(FILE)).toBeUndefined();
    expect(await getIndexEntry('c1')).not.toHaveProperty('written');
  });

  it('waits for a queued clip, and keeps trying after a failed write', async () => {
    const { saveVectors, queueClip, flush, putIndexEntry } = await load();
    const entry = await outboxEntry({ id: 'c1' });
    await queueClip(entry);
    await putIndexEntry(vectors(entry.clip));
    await saveVectors(vault.handle);
    expect(vault.paths()).toEqual([]);

    await flush(vault.handle);
    vault.shared.failWrites.add(FILE);
    await expect(saveVectors(vault.handle)).rejects.toThrow('Disk full');
    vault.shared.failWrites.clear();
    await saveVectors(vault.handle);
    expect(parseVectors((await vault.text(FILE))!)?.id).toBe('c1');
  });

  it('leaves an up-to-date file from another computer, and fp16 vectors where only q4 runs', async () => {
    const { saveVectors, clip, getIndexEntry } = await indexed(modelKey('q4'));
    const theirs = serializeVectors(vectors(clip, modelKey('fp16'), 5));
    vault.put(FILE, theirs);
    await saveVectors(vault.handle);
    expect(await vault.text(FILE)).toBe(theirs);
    expect(await getIndexEntry('c1')).toMatchObject({ model: modelKey('q4'), written: true });
  });

  it.each([
    ['q4 vectors', (clip: Clip) => serializeVectors(vectors(clip, modelKey('q4')))],
    ['vectors of the clip before a change', (clip: Clip) => serializeVectors(vectors({ ...clip, note: 'Old' }))],
    ['a file it can’t read', () => '{"format":'],
  ])('replaces %s with fp16 ones', async (_what, old) => {
    const { saveVectors, clip, entry } = await indexed();
    vault.put(FILE, old(clip));
    await saveVectors(vault.handle);
    expect(parseVectors((await vault.text(FILE))!)).toEqual(entry);
  });

  it('doesn’t bring back the folder of a clip removed outside Ponds', async () => {
    const { saveVectors } = await indexed();
    vault.delete('.ponds/clips/c1');
    await saveVectors(vault.handle);
    expect(vault.writes).toEqual([]);
  });
});
