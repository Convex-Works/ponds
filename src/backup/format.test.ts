import { describe, expect, it } from 'vitest';
import { HISTORY, IMAGES, MANIFEST, parseManifest, readManifest, readSnapshot, writeSnapshot } from './format';
import { images, item, MemoryDirectory } from './test-helpers';

const snapshot = () => ({ items: [item()], images: [images()], revision: 1 });

describe('portable folder backup', () => {
  it('round trips clip metadata and image bytes, rebuilding derived embeddings', async () => {
    const folder = new MemoryDirectory();
    await writeSnapshot(folder.handle, snapshot(), 'writer');
    const manifest = (await readManifest(folder.handle))!;
    expect(manifest.entries[0]!.item).toEqual({ ...item(), embedding: { state: 'pending' } });
    const restored = await readSnapshot(folder.handle, manifest);
    expect(await restored[0]!.viewport.text()).toBe('image-bytes');
    expect(restored[0]!.viewport.type).toBe('image/png');
    expect(folder.directories.get(IMAGES)!.files.size).toBe(1);
  });

  it('does not rewrite unchanged images', async () => {
    const folder = new MemoryDirectory();
    await writeSnapshot(folder.handle, snapshot(), 'writer');
    await writeSnapshot(folder.handle, snapshot(), 'writer');
    expect(folder.directories.get(IMAGES)!.writes).toHaveLength(1);
  });

  it('keeps the previous backup readable after an interrupted index write', async () => {
    const folder = new MemoryDirectory();
    await writeSnapshot(folder.handle, snapshot(), 'writer');
    const previous = await readManifest(folder.handle);
    folder.failWrite = MANIFEST;
    const changed = snapshot();
    changed.items[0]!.note = 'Changed';
    changed.images = [images('clip-1', 'new-image')];
    await expect(writeSnapshot(folder.handle, changed, 'writer')).rejects.toThrow('Disk full');
    expect(await readManifest(folder.handle)).toEqual(previous);
    expect(await (await readSnapshot(folder.handle, previous!))[0]!.viewport.text()).toBe('image-bytes');
  });

  it('recovers from an interrupted first write and repairs corrupted image files', async () => {
    const folder = new MemoryDirectory();
    folder.failWrite = MANIFEST;
    await expect(writeSnapshot(folder.handle, snapshot(), 'writer')).rejects.toThrow();
    expect(await readManifest(folder.handle)).toBeNull();
    folder.failWrite = undefined;
    const manifest = await writeSnapshot(folder.handle, snapshot(), 'writer');
    const assets = folder.directories.get(IMAGES)!;
    const hash = manifest.entries[0]!.images!.crop.hash;
    assets.files.set(hash, new Blob(['wrong-bytes']));
    await writeSnapshot(folder.handle, snapshot(), 'writer');
    expect(await assets.files.get(hash)!.text()).toBe('image-bytes');
  });

  it('does not replace an index when a live image is missing', async () => {
    const folder = new MemoryDirectory();
    await writeSnapshot(folder.handle, snapshot(), 'writer');
    const before = await readManifest(folder.handle);
    await expect(writeSnapshot(folder.handle, { ...snapshot(), images: [] }, 'writer')).rejects.toThrow('missing its image');
    expect(await readManifest(folder.handle)).toEqual(before);
  });

  it('rejects corrupt and missing image files before restore', async () => {
    const folder = new MemoryDirectory();
    const manifest = await writeSnapshot(folder.handle, snapshot(), 'writer');
    const assets = folder.directories.get(IMAGES)!;
    const ref = manifest.entries[0]!.images!.crop;
    assets.files.set(ref.hash, new Blob(['wrong-bytes']));
    await expect(readSnapshot(folder.handle, manifest)).rejects.toThrow('damaged');
    assets.files.delete(ref.hash);
    await expect(readSnapshot(folder.handle, manifest)).rejects.toThrow('missing');
  });

  it('retains five versions and their images, preserving unrelated files', async () => {
    const folder = new MemoryDirectory();
    for (let i = 0; i < 8; i++) {
      const current = snapshot();
      current.images = [images('clip-1', `image-${i}`)];
      await writeSnapshot(folder.handle, current, 'writer');
      const assets = folder.directories.get(IMAGES)!;
      assets.files.set('personal-file.txt', new Blob(['untouched']));
    }
    const history = folder.directories.get(HISTORY)!;
    expect(history.files.size).toBe(4);
    const manifests = [(await readManifest(folder.handle))!];
    for (const name of history.files.keys()) manifests.push((await readManifest(history.handle, name))!);
    for (const manifest of manifests) await expect(readSnapshot(folder.handle, manifest)).resolves.toHaveLength(1);
    expect(folder.directories.get(IMAGES)!.files.size).toBe(6);
    expect(await folder.directories.get(IMAGES)!.files.get('personal-file.txt')!.text()).toBe('untouched');
  });

  it('backs up tombstones without retaining their current images', async () => {
    const folder = new MemoryDirectory();
    const deleted = { ...item(), deletedAt: 2000 };
    const manifest = await writeSnapshot(folder.handle, { items: [deleted], images: [], revision: 2 }, 'writer');
    expect(manifest.entries[0]!.images).toBeUndefined();
    expect(await readSnapshot(folder.handle, manifest)).toEqual([]);
  });

  it('accepts negative document coordinates and files with no declared MIME type', async () => {
    const folder = new MemoryDirectory();
    const current = snapshot();
    current.items[0]!.selection = { x: -5, y: -10, width: 20, height: 20 };
    current.images = [{ id: 'clip-1', viewport: new Blob(['image']), crop: new Blob(['image']) }];
    await expect(writeSnapshot(folder.handle, current, 'writer')).resolves.toBeDefined();
  });

  it('rejects unsupported formats, duplicate IDs, unsafe paths and malformed items', async () => {
    const folder = new MemoryDirectory();
    const manifest = await writeSnapshot(folder.handle, snapshot(), 'writer');
    expect(() => parseManifest({ ...manifest, version: 2 })).toThrow('newer');
    expect(() => parseManifest({ ...manifest, entries: [...manifest.entries, ...manifest.entries] })).toThrow('duplicate');
    const broken = structuredClone(manifest);
    broken.entries[0]!.images!.crop.hash = '../secret';
    expect(() => parseManifest(broken)).toThrow('image information');
    const badItem = structuredClone(manifest);
    (badItem.entries[0]!.item.page as any).title = {};
    expect(() => parseManifest(badItem)).toThrow('invalid');
    const unsafeUrl = structuredClone(manifest);
    unsafeUrl.entries[0]!.item.page.url = 'javascript:alert(1)';
    expect(() => parseManifest(unsafeUrl)).toThrow('invalid');
    expect(() => parseManifest({ ...manifest, savedAt: 1e100 })).toThrow('damaged');
  });
});
