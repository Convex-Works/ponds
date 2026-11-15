import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { sha256 } from '../shared/sha256';
import { serializeClip } from './format';
import { clip, fakeDecode, fakeDisplayCopy, imageBytes, MemoryDirectory, outboxEntry, videoBytes } from './test-helpers';

vi.mock('../shared/messages', () => ({ emit: vi.fn() }));

const NOW = Date.parse('2026-11-03T10:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

let vault: MemoryDirectory;

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vault = new MemoryDirectory();
});

async function load() {
  const db = await import('../shared/db');
  const { scan } = await import('./scan');
  const { emit } = await import('../shared/messages');
  vi.mocked(emit).mockClear();
  const run = (now = NOW) => scan(vault.handle, { decode: fakeDecode, displayCopy: fakeDisplayCopy, now: () => now });
  return { ...db, run, emit: vi.mocked(emit) };
}

/** A record on disk for a file already in the vault, plus any extra fields. */
async function writeRecord(id: string, path: string, extra: Record<string, unknown> = {}, overrides = {}) {
  const file = vault.get(path)!;
  const record = clip({ id, media: { path, sha256: await sha256(file), size: file.size, ...(await fakeDecode(file)) }, ...overrides });
  vault.put(`.ponds/clips/${id}/clip.json`, serializeClip(record, extra));
  return record;
}

describe('scan', () => {
  it('turns an image dropped into the folder into a clip, and then writes nothing', async () => {
    const { run, listClips } = await load();
    vault.put('moodboard/Blue Chair.png', imageBytes(100, 80));
    const first = await run();
    const clips = await listClips();
    expect(clips).toHaveLength(1);
    expect(clips[0]).toMatchObject({ kind: 'file', note: '', createdAt: NOW, updatedAt: NOW, content: '', media: { path: 'moodboard/Blue Chair.png', width: 100, height: 80 } });
    expect(first.changed).toEqual([clips[0]!.id]);
    expect(await vault.json(`.ponds/clips/${clips[0]!.id}/clip.json`)).toMatchObject({ format: 'ponds.clip', kind: 'file', media: { path: 'moodboard/Blue Chair.png' } });

    const writes = vault.writes.length;
    const second = await run(NOW + 1000);
    expect(second).toEqual({ changed: [], damaged: 0, stopped: false });
    expect(vault.writes.length).toBe(writes);
  });

  it('skips hidden names, non-images and files that don’t decode', async () => {
    const { run, listClips } = await load();
    vault.put('.git/a.png', imageBytes());
    vault.put('.hidden.png', imageBytes());
    vault.put('notes.txt', 'hello');
    vault.put('broken.png', 'not an image');
    vault.put('Folder.png/inside.jpg', imageBytes(10, 10, 'inside'));
    await run();
    expect((await listClips()).map((c) => c.media.path)).toEqual(['Folder.png/inside.jpg']);
  });

  it('follows a renamed file, keeping the note and unknown fields', async () => {
    const { run, getClip } = await load();
    vault.put('a.png', imageBytes());
    await writeRecord('c1', 'a.png', { comments: ['keep me'], plugin: { x: 1 } }, { note: 'My note' });
    await run();
    vault.move('a.png', 'moved/b.png');
    const result = await run(NOW + 5000);
    expect(result.changed).toEqual(['c1']);
    const json = await vault.json('.ponds/clips/c1/clip.json');
    expect(json).toMatchObject({ id: 'c1', note: 'My note', media: { path: 'moved/b.png' }, comments: ['keep me'], plugin: { x: 1 } });
    expect(json.updated).toBe(new Date(NOW + 5000).toISOString());
    expect((await getClip('c1'))?.media.path).toBe('moved/b.png');
  });

  it('picks up an edited file: new hash and size, same clip', async () => {
    const { run, getClip, listClips } = await load();
    vault.put('a.png', imageBytes(100, 80, 'v1'));
    await writeRecord('c1', 'a.png');
    await run();
    vault.put('a.png', imageBytes(300, 200, 'version 2'));
    await run(NOW + 1);
    const edited = await getClip('c1');
    expect(edited?.media).toEqual({ path: 'a.png', sha256: await sha256(vault.get('a.png')!), size: vault.get('a.png')!.size, width: 300, height: 200 });
    expect(await listClips()).toHaveLength(1);
  });

  it('hides a clip whose file is gone but keeps its record, and brings it back', async () => {
    const { run, getClip } = await load();
    vault.put('a.png', imageBytes());
    await writeRecord('c1', 'a.png');
    await run();
    const image = vault.get('a.png')!;
    vault.delete('a.png');
    expect((await run()).changed).toEqual(['c1']);
    expect(await getClip('c1')).toBeUndefined();
    expect(vault.get('.ponds/clips/c1/clip.json')).toBeDefined();

    vault.put('a.png', image, image.lastModified);
    await run();
    expect(await getClip('c1')).toBeDefined();
  });

  it('treats a move and an edit at once as a new clip (the old one hidden)', async () => {
    const { run, listClips } = await load();
    vault.put('a.png', imageBytes(100, 80, 'v1'));
    await writeRecord('c1', 'a.png');
    await run();
    vault.delete('a.png');
    vault.put('b.png', imageBytes(100, 80, 'v2'));
    await run();
    const clips = await listClips();
    expect(clips.map((c) => [c.kind, c.media.path])).toEqual([['file', 'b.png']]);
    expect(vault.get('.ponds/clips/c1/clip.json')).toBeDefined();
  });

  it('makes a clip for each extra copy of a file', async () => {
    const { run, listClips } = await load();
    vault.put('a.png', imageBytes());
    await writeRecord('c1', 'a.png');
    vault.put('a copy.png', imageBytes());
    await run();
    const clips = await listClips();
    expect(clips.map((c) => c.media.path).sort()).toEqual(['a copy.png', 'a.png']);
    expect(clips.find((c) => c.media.path === 'a.png')?.id).toBe('c1');
  });

  it('leaves a damaged record alone and creates nothing until it is fixed', async () => {
    const { run, listClips } = await load();
    vault.put('a.png', imageBytes());
    const good = await writeRecord('c1', 'a.png', { extra: true });
    const text = (await vault.text('.ponds/clips/c1/clip.json'))!;
    vault.put('.ponds/clips/c1/clip.json', text.slice(0, 40)); // cut off mid-edit
    const damaged = await run();
    expect(damaged.damaged).toBe(1);
    expect(await listClips()).toEqual([]);
    expect(await vault.text('.ponds/clips/c1/clip.json')).toBe(text.slice(0, 40));
    expect(vault.paths().filter((p) => p.endsWith('clip.json'))).toEqual(['.ponds/clips/c1/clip.json']);

    vault.put('.ponds/clips/c1/clip.json', text);
    const fixed = await run();
    expect(fixed.damaged).toBe(0);
    expect((await listClips()).map((c) => [c.id, c.note])).toEqual([['c1', good.note]]);
  });

  it('does not count an empty record (a failed first write) as damaged', async () => {
    const { run, listClips } = await load();
    vault.put('a.png', imageBytes());
    vault.put('.ponds/clips/c1/clip.json', '');
    expect((await run()).damaged).toBe(0);
    expect(await listClips()).toHaveLength(1);
  });

  it('counts a record whose id isn’t its folder name as damaged', async () => {
    const { run } = await load();
    vault.put('a.png', imageBytes());
    await writeRecord('c1', 'a.png');
    vault.put('.ponds/clips/c2/clip.json', (await vault.text('.ponds/clips/c1/clip.json'))!);
    expect((await run()).damaged).toBe(1);
  });

  it('keeps a clip whose file is an iCloud placeholder, without reading it', async () => {
    const { run, getClip } = await load();
    vault.put('photos/a.png', imageBytes());
    const record = await writeRecord('c1', 'photos/a.png');
    await run();
    vault.delete('photos/a.png');
    vault.put('photos/.a.png.icloud', 'bplist');
    const result = await run();
    expect(result.changed).toEqual([]);
    expect((await getClip('c1'))?.media).toEqual(record.media);
  });

  it('keeps a clip whose file can’t be read right now', async () => {
    const { run, getClip, listClips } = await load();
    vault.put('a.png', imageBytes());
    await writeRecord('c1', 'a.png');
    await run();
    vault.put('a.png', imageBytes(100, 80, 'changed'));
    vault.shared.unreadable.add('a.png');
    await run();
    expect(await getClip('c1')).toBeDefined();
    expect(await listClips()).toHaveLength(1);
  });

  it('does not create records for unmatched images while a clip.json is not downloaded', async () => {
    const { run, listClips } = await load();
    vault.put('a.png', imageBytes());
    vault.put('.ponds/clips/c1/.clip.json.icloud', 'bplist');
    const result = await run();
    expect(result.damaged).toBe(1);
    expect(await listClips()).toEqual([]);
  });

  it('never touches queued clips, nor turns their half-written image into a clip', async () => {
    const { run, queueClip, listClips, getOutbox } = await load();
    const entry = await outboxEntry({ id: 'q1', path: 'Clips/q.png' });
    await queueClip(entry);
    vault.put('Clips/q.png', entry.media); // written before the write was cut short
    vault.put('.ponds/clips/q1/clip.json', 'half');
    const result = await run();
    expect(result.damaged).toBe(0);
    expect((await listClips()).map((c) => c.id)).toEqual(['q1']);
    expect(await getOutbox('q1')).toBeDefined();
    expect(await vault.text('.ponds/clips/q1/clip.json')).toBe('half');
  });

  it('reads page.md only when the record changed', async () => {
    const { run, getClip } = await load();
    vault.put('a.png', imageBytes());
    await writeRecord('c1', 'a.png', {}, { kind: 'page' });
    vault.put('.ponds/clips/c1/page.md', '# Page text');
    await run();
    expect((await getClip('c1'))?.content).toBe('# Page text');

    vault.put('.ponds/clips/c1/page.md', '# Edited, but the record says nothing changed');
    await run();
    expect((await getClip('c1'))?.content).toBe('# Page text');

    await writeRecord('c1', 'a.png', {}, { kind: 'page', updatedAt: NOW + 1 });
    await run();
    expect((await getClip('c1'))?.content).toBe('# Edited, but the record says nothing changed');
  });

  it('drops a clip whose folder was deleted; its image becomes a new clip', async () => {
    const { run, getClip, listClips } = await load();
    vault.put('a.png', imageBytes());
    await writeRecord('c1', 'a.png');
    await run();
    vault.delete('.ponds/clips/c1');
    await run();
    expect(await getClip('c1')).toBeUndefined();
    expect((await listClips()).map((c) => [c.kind, c.media.path])).toEqual([['file', 'a.png']]);
  });

  it('hashes only files whose size or modified time changed', async () => {
    const { run } = await load();
    vault.put('a.png', imageBytes());
    await run();
    const digest = vi.spyOn(crypto.subtle, 'digest');
    await run();
    expect(digest).not.toHaveBeenCalled();
    vault.put('a.png', imageBytes(100, 80, 'other'));
    await run();
    expect(digest).toHaveBeenCalledTimes(1);
    digest.mockRestore();
  });

  it('makes display copies for large images and drops them when unused', async () => {
    const { run, getThumb, thumbHashes, listClips } = await load();
    vault.put('big.png', imageBytes(4000, 3000, 'big'));
    vault.put('small.png', imageBytes(100, 100, 'small'));
    vault.put('icon.bmp', imageBytes(32, 32, 'bmp', ''));
    await run();
    const big = (await listClips()).find((c) => c.media.path === 'big.png')!;
    expect(await (await getThumb(big.media.sha256))?.text()).toBe('thumb:4000x3000');
    expect(await thumbHashes()).toHaveLength(2); // big.png and the BMP

    vault.delete('big.png');
    await run();
    expect(await getThumb(big.media.sha256)).toBeUndefined();
  });

  it('turns a video into a clip with its length, and gives it a poster', async () => {
    const { run, listClips, getThumb, allFileEntries } = await load();
    vault.put('reel/Turntable.mov', videoBytes(1080, 1920, 7.5, 'mov', 'video/quicktime'));
    await run();
    const [video] = await listClips();
    expect(video).toMatchObject({ kind: 'file', media: { path: 'reel/Turntable.mov', width: 1080, height: 1920, duration: 7.5 } });
    expect(await vault.json(`.ponds/clips/${video!.id}/clip.json`)).toMatchObject({ media: { duration: 7.5 } });
    expect(await (await getThumb(video!.media.sha256))?.text()).toBe('poster:1080x1920');
    expect((await allFileEntries())[0]).toMatchObject({ path: 'reel/Turntable.mov', duration: 7.5 });
  });

  it('keeps a moved video’s length, and picks up an edited one’s', async () => {
    const { run, getClip } = await load();
    vault.put('a.mp4', videoBytes(640, 360, 3, 'a'));
    await writeRecord('c1', 'a.mp4');
    vault.move('a.mp4', 'b.mp4');
    await run();
    expect((await getClip('c1'))?.media).toMatchObject({ path: 'b.mp4', duration: 3 });

    vault.put('b.mp4', videoBytes(640, 360, 9, 'trimmed'));
    await run();
    expect((await getClip('c1'))?.media).toMatchObject({ path: 'b.mp4', duration: 9 });
  });

  it('leaves out videos too large to hash, and videos that don’t decode', async () => {
    vi.doMock('../shared/media', async (actual) => ({ ...(await actual<typeof import('../shared/media')>()), MAX_VIDEO_BYTES: 64 }));
    const { run, listClips, allFileEntries } = await load();
    vault.put('long.webm', videoBytes(640, 360, 600, 'x'.repeat(64), 'video/webm'));
    vault.put('broken.mp4', 'not a video');
    vault.put('short.webm', videoBytes(640, 360, 2, 's', 'video/webm'));
    await run();
    expect((await listClips()).map((c) => c.media.path)).toEqual(['short.webm']);
    expect((await allFileEntries()).map((e) => e.path).sort()).toEqual(['broken.mp4', 'short.webm']);
    vi.doUnmock('../shared/media');
  });

  it('removes trash older than 30 days', async () => {
    const { run } = await load();
    vault.put(`.ponds/trash/${NOW - 31 * DAY}-old/a.png`, 'x');
    vault.put(`.ponds/trash/${NOW - 29 * DAY}-recent/a.png`, 'x');
    vault.put('.ponds/trash/notes.txt', 'not ours');
    await run();
    expect(vault.paths().filter((p) => p.startsWith('.ponds/trash'))).toEqual([
      `.ponds/trash/${NOW - 29 * DAY}-recent/a.png`,
      '.ponds/trash/notes.txt',
    ]);
  });

  it('stops early without applying anything', async () => {
    const { listClips } = await load();
    const { scan } = await import('./scan');
    vault.put('a.png', imageBytes());
    const result = await scan(vault.handle, { decode: fakeDecode, shouldStop: () => true });
    expect(result.stopped).toBe(true);
    expect(await listClips()).toEqual([]);
    expect(vault.writes).toEqual([]);
  });

  it('after a reinstall, shows existing clips without hashing them', async () => {
    const { listClips } = await load();
    const { scan } = await import('./scan');
    for (let i = 0; i < 5; i++) {
      vault.put(`photos/${i}.png`, imageBytes(100, 80, String(i)));
      await writeRecord(`c${i}`, `photos/${i}.png`, {}, { note: `note ${i}` });
    }
    const digest = vi.spyOn(crypto.subtle, 'digest');
    const progress: number[][] = [];
    const result = await scan(vault.handle, { decode: fakeDecode, now: () => NOW, onProgress: (done, total) => progress.push([done, total]) });
    expect(digest).not.toHaveBeenCalled();
    digest.mockRestore();
    expect(progress).toEqual([[0, 0]]); // only "reading folder" while it lists a folder seen for the first time
    expect(result.changed).toHaveLength(5);
    expect((await listClips()).map((c) => c.note).sort()).toEqual(['note 0', 'note 1', 'note 2', 'note 3', 'note 4']);
  });

  it('hashes a file the record gives another size for', async () => {
    const { run, getClip } = await load();
    vault.put('a.png', imageBytes(100, 80, 'v1'));
    await writeRecord('c1', 'a.png');
    vault.put('a.png', imageBytes(300, 200, 'a longer version'));
    await run();
    expect((await getClip('c1'))?.media).toMatchObject({ width: 300, height: 200, size: vault.get('a.png')!.size });
  });

  it('reports no progress for a scan with nothing to hash', async () => {
    const { scan } = await import('./scan');
    await load();
    vault.put('a.png', imageBytes());
    await scan(vault.handle, { decode: fakeDecode });
    const onProgress = vi.fn();
    await scan(vault.handle, { decode: fakeDecode, onProgress });
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('fills the library in batches while it hashes', async () => {
    const { emit, listClips } = await load();
    const { scan } = await import('./scan');
    vault.put('seen.png', imageBytes(1, 1, 'seen'));
    await scan(vault.handle, { decode: fakeDecode });
    emit.mockClear();
    for (let i = 0; i < 60; i++) vault.put(`new/${String(i).padStart(2, '0')}.png`, imageBytes(10, 10, `n${i}`));
    const progress: number[][] = [];
    await scan(vault.handle, { decode: fakeDecode, onProgress: (done, total) => progress.push([done, total]) });
    const batches = emit.mock.calls.filter(([type]) => type === 'event/clips').map(([, event]) => (event as { ids: string[] }).ids.length);
    // At most 25 per batch (fewer if a batch takes 500 ms), all of them in the end.
    expect(batches.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...batches)).toBeLessThanOrEqual(25);
    expect(batches.reduce((a, b) => a + b, 0)).toBe(60);
    expect(progress[0]).toEqual([0, 60]);
    expect(progress.at(-1)).toEqual([60, 60]);
    expect(progress.length).toBe(batches.length + 1);
    expect(await listClips()).toHaveLength(61);
  });

  it('shows what it knows before hashing, keeping clips it hasn’t resolved yet', async () => {
    const { listClips, getClip } = await load();
    const { scan } = await import('./scan');
    vault.put('a.png', imageBytes(10, 10, 'a'));
    vault.put('b.png', imageBytes(10, 10, 'b'));
    await writeRecord('ca', 'a.png');
    const before = await writeRecord('cb', 'b.png');
    await scan(vault.handle, { decode: fakeDecode });
    vault.put('b.png', imageBytes(20, 20, 'b, edited')); // needs hashing now

    let stop = false;
    const result = await scan(vault.handle, { decode: fakeDecode, shouldStop: () => stop, onProgress: () => (stop = true) });
    expect(result.stopped).toBe(true);
    expect((await listClips()).map((c) => c.id).sort()).toEqual(['ca', 'cb']);
    expect((await getClip('cb'))?.media).toEqual(before.media); // as it was, until hashed

    await scan(vault.handle, { decode: fakeDecode });
    expect((await getClip('cb'))?.media).toMatchObject({ width: 20, height: 20 });
  });

  it('keeps notes with their images when two files swap names', async () => {
    const { run, getClip } = await load();
    vault.put('a.png', imageBytes(10, 10, 'apple'));
    vault.put('b.png', imageBytes(10, 10, 'banana!'));
    await writeRecord('ca', 'a.png', {}, { note: 'apple' });
    await writeRecord('cb', 'b.png', {}, { note: 'banana' });
    await run();
    vault.move('a.png', 'tmp.png');
    vault.move('b.png', 'a.png');
    vault.move('tmp.png', 'b.png');
    await run();
    expect((await getClip('ca'))?.media.path).toBe('b.png');
    expect((await getClip('cb'))?.media.path).toBe('a.png');
  });

  it('tells pages which clips changed', async () => {
    const { run, emit, listClips } = await load();
    vault.put('a.png', imageBytes());
    await run();
    expect(emit).toHaveBeenCalledWith('event/clips', { ids: [(await listClips())[0]!.id] });
  });
});
