// Embeds pending items one at a time, in the offscreen document. A single
// loop: kicks while it runs only make it look again before it stops.

import { db, getImages, getItem, pendingItems, putVectors, updateItem } from '@/shared/db';
import { emit } from '@/shared/messages';
import { currentModelKey, embedItem, ModelUnavailable } from './model';

let running = false;
let again = false;
let staleChecked = false;

/** Starts the loop, or asks the running loop to check again when it's done. */
export function kickQueue(): void {
  if (running) {
    again = true;
    return;
  }
  running = true;
  void loop().finally(() => {
    running = false;
  });
}

async function loop(): Promise<void> {
  do {
    again = false;
    try {
      if (!(await drain())) return; // model unavailable: items stay pending until it loads
      // Needs the loaded model's key; runs on the first loop after it's ready.
      if (!staleChecked && currentModelKey()) {
        staleChecked = true;
        if ((await markStale()) > 0) again = true;
      }
    } catch (error) {
      console.error('[ponds] embedding queue failed', error);
      return;
    }
  } while (again);
}

/** Embeds every pending item. Returns false if the model can't be used. */
async function drain(): Promise<boolean> {
  for (;;) {
    const items = await pendingItems();
    if (items.length === 0) return true;
    for (const item of items) {
      try {
        await embedOne(item.id);
      } catch (error) {
        if (error instanceof ModelUnavailable) return false;
        console.warn('[ponds] embedding failed for', item.id, error);
        const failed = await updateItem(item.id, (it) => {
          it.embedding = { state: 'failed', error: error instanceof Error ? error.message : String(error) };
        }, false);
        if (failed) emit('event/items', { ids: [item.id] });
      }
    }
  }
}

async function embedOne(id: string): Promise<void> {
  const item = await getItem(id);
  if (!item || item.embedding.state !== 'pending') return;
  const images = await getImages(id);
  if (!images) throw new Error('The item has no stored image');

  const { key, visual, meaning } = await embedItem(item, images.crop);

  // Deleted while we worked: don't bring its vectors back.
  const current = await getItem(id);
  if (!current || current.updatedAt !== item.updatedAt || current.embedding.state !== 'pending') return;
  await putVectors({ id, model: key, visual, meaning });
  await updateItem(id, (it) => {
    it.embedding = { state: 'done', model: key, updatedAt: Date.now() };
  }, false);
  emit('event/items', { ids: [id] });
}

/**
 * Marks items embedded by another model setup (id, revision or dtype) as
 * pending, so they're re-embedded. Old vectors stay usable until replaced.
 * Reads the vectors store once per offscreen session (~6 KB per item), not
 * the items with their page content.
 */
async function markStale(): Promise<number> {
  const key = currentModelKey();
  if (!key) return 0;

  const stale: string[] = [];
  const tx = (await db()).transaction('vectors');
  for (let cursor = await tx.store.openCursor(); cursor; cursor = await cursor.continue()) {
    if (cursor.value.model !== key) stale.push(cursor.value.id);
  }
  await tx.done;

  for (const id of stale) {
    await updateItem(id, (it) => {
      if (!it.deletedAt && it.embedding.state === 'done') it.embedding = { ...it.embedding, state: 'pending' };
    }, false);
  }
  if (stale.length) emit('event/items', { ids: stale });
  return stale.length;
}
