// IndexedDB access, shared by the background worker, the offscreen document
// and extension pages (they all share the extension's origin).

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { EmbeddingState, Item, ItemImages, ItemVectors } from './types';

interface PondsDB extends DBSchema {
  meta: { key: string; value: unknown };
  items: {
    key: string;
    value: Item;
    indexes: { createdAt: number; embeddingState: EmbeddingState };
  };
  images: { key: string; value: ItemImages };
  vectors: { key: string; value: ItemVectors };
}

const DB_NAME = 'ponds';
const DB_VERSION = 2;

let opening: Promise<IDBPDatabase<PondsDB>> | undefined;

export function db(): Promise<IDBPDatabase<PondsDB>> {
  opening ??= openDB<PondsDB>(DB_NAME, DB_VERSION, {
    upgrade(database, oldVersion) {
      if (oldVersion < 2) database.createObjectStore('meta');
      if (oldVersion >= 1) return;
      const items = database.createObjectStore('items', { keyPath: 'id' });
      items.createIndex('createdAt', 'createdAt');
      items.createIndex('embeddingState', 'embedding.state');
      database.createObjectStore('images', { keyPath: 'id' });
      database.createObjectStore('vectors', { keyPath: 'id' });
    },
  });
  return opening;
}

/** Stores a new item with its images in one transaction. */
export async function addItem(item: Item, images: ItemImages): Promise<void> {
  const d = await db();
  const tx = d.transaction(['items', 'images', 'meta'], 'readwrite');
  const revision = Number(await tx.objectStore('meta').get('revision') ?? 0);
  await Promise.all([tx.objectStore('items').put(item), tx.objectStore('images').put(images), tx.objectStore('meta').put(revision + 1, 'revision'), tx.done]);
}

export async function getItem(id: string): Promise<Item | undefined> {
  const item = await (await db()).get('items', id);
  return item && !item.deletedAt ? item : undefined;
}

/** All live items, newest first. */
export async function listItems(): Promise<Item[]> {
  const all = await (await db()).getAllFromIndex('items', 'createdAt');
  return all.filter((item) => !item.deletedAt).reverse();
}

/** Content changes bump the backup revision and `updatedAt`; derived embedding updates do neither. */
export async function updateItem(id: string, change: (item: Item) => void, contentChange = true): Promise<Item | undefined> {
  const d = await db();
  const tx = d.transaction(['items', 'meta'], 'readwrite');
  const item = await tx.objectStore('items').get(id);
  if (!item) return undefined;
  change(item);
  if (contentChange) {
    item.updatedAt = Date.now();
    const revision = Number(await tx.objectStore('meta').get('revision') ?? 0);
    await tx.objectStore('meta').put(revision + 1, 'revision');
  }
  await Promise.all([tx.objectStore('items').put(item), tx.done]);
  return item;
}

/** Soft-deletes an item and drops its images and vectors. */
export async function deleteItem(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['items', 'images', 'vectors', 'meta'], 'readwrite');
  const item = await tx.objectStore('items').get(id);
  if (item) {
    item.deletedAt = item.updatedAt = Date.now();
    await tx.objectStore('items').put(item);
    const revision = Number(await tx.objectStore('meta').get('revision') ?? 0);
    await tx.objectStore('meta').put(revision + 1, 'revision');
  }
  await Promise.all([tx.objectStore('images').delete(id), tx.objectStore('vectors').delete(id), tx.done]);
}

/** Replaces an item's images (e.g. an upload's display copy once it is encoded). */
export async function putImages(images: ItemImages): Promise<void> {
  const tx = (await db()).transaction(['images', 'meta'], 'readwrite');
  const revision = Number(await tx.objectStore('meta').get('revision') ?? 0);
  await Promise.all([tx.objectStore('images').put(images), tx.objectStore('meta').put(revision + 1, 'revision'), tx.done]);
}

export async function getImages(id: string): Promise<ItemImages | undefined> {
  return (await db()).get('images', id);
}

/** Items waiting for embedding, oldest first. */
export async function pendingItems(): Promise<Item[]> {
  const pending = await (await db()).getAllFromIndex('items', 'embeddingState', 'pending');
  return pending.filter((item) => !item.deletedAt).sort((a, b) => a.createdAt - b.createdAt);
}

export async function putVectors(vectors: ItemVectors): Promise<void> {
  await (await db()).put('vectors', vectors);
}

export async function getVectors(id: string): Promise<ItemVectors | undefined> {
  return (await db()).get('vectors', id);
}

export async function allVectors(): Promise<ItemVectors[]> {
  return (await db()).getAll('vectors');
}
