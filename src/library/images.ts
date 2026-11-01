// The one pool of image URLs for the library page.

import { getImages } from '../shared/db';
import { UrlPool } from './urls';

export type ImageKind = 'crop' | 'viewport';

const pool = new UrlPool({
  async load(key) {
    const [id, kind] = splitKey(key);
    const images = await getImages(id);
    return images?.[kind];
  },
});

function splitKey(key: string): [string, ImageKind] {
  const i = key.lastIndexOf(':');
  return [key.slice(0, i), key.slice(i + 1) as ImageKind];
}

export function acquireImage(id: string, kind: ImageKind): Promise<string | undefined> {
  return pool.acquire(`${id}:${kind}`);
}

export function releaseImage(id: string, kind: ImageKind): void {
  pool.release(`${id}:${kind}`);
}

export function dropImages(id: string): void {
  pool.drop(`${id}:crop`);
  pool.drop(`${id}:viewport`);
}
