import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { expect, it } from 'vitest';
import { getVaultConfig, listClips, listOutbox } from './db';

it('opens the database of Ponds 0.1.0, queued clips included', async () => {
  const old = await openDB('ponds-cache', 1, {
    upgrade(database) {
      database.createObjectStore('meta');
      database.createObjectStore('clips', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
      for (const [name, keyPath] of [['files', 'path'], ['thumbs', 'sha256'], ['index', 'id'], ['outbox', 'id']] as const) database.createObjectStore(name, { keyPath });
    },
  });
  const image = { path: 'Clips/a.png', sha256: 'a', size: 1, width: 1, height: 1 };
  const saved = { id: 'saved', createdAt: 1, note: 'Kept', image };
  const queued = { id: 'queued', createdAt: 2, note: 'Waiting', image, imageUrl: 'https://example.com/a.png' };
  // From a build after 0.1.0, which already used the current names.
  const current = { id: 'current', createdAt: 3, note: '', media: image };
  await old.put('meta', { name: 'Vault' }, 'vault');
  for (const clip of [saved, queued, current]) await old.put('clips', clip);
  await old.put('outbox', { id: 'queued', clip: queued, image: new Blob(['x']), queuedAt: 5 });
  old.close();

  const media = image;
  const { image: _, imageUrl, ...rest } = queued;
  const renamed = { ...rest, media, mediaUrl: imageUrl };
  expect(await listClips()).toEqual([current, renamed, { id: 'saved', createdAt: 1, note: 'Kept', media }]);
  expect(await listOutbox()).toEqual([{ id: 'queued', clip: renamed, media: expect.any(Blob), queuedAt: 5 }]);
  expect(await getVaultConfig()).toEqual({ name: 'Vault' });
});
