// The one pool of image URLs for the library page. A clip's image comes from
// the outbox while it is still queued, else its display copy, else the file
// in the vault. Keys include the file's hash, so an edited file reloads. A
// video's image is its poster, never the video file: an <img> can't show it.

import { getOutbox, getThumb } from '../shared/db';
import { isVideoPath } from '../shared/media';
import type { Clip } from '../shared/types';
import { readVaultFile } from '../vault/client';
import { clipDir, VIEWPORT_FILE } from '../vault/format';
import { UrlPool } from './urls';

/** `image`: the clip's image, or a video's poster. `viewport`: the full screenshot behind an element or region crop. */
export type ImageKind = 'image' | 'viewport';

/** Where to read each key's image from, set as it is acquired. */
const paths = new Map<string, string>();

const pool = new UrlPool({
  async load(key) {
    const id = key.slice(0, key.indexOf(':'));
    const kind = key.slice(key.lastIndexOf(':') + 1) as ImageKind;
    const queued = await getOutbox(id);
    if (kind === 'viewport') return queued?.viewport ?? (await readVaultFile(`${clipDir(id)}/${VIEWPORT_FILE}`));
    const path = paths.get(key) ?? '';
    const video = isVideoPath(path);
    if (queued) return video ? queued.poster : queued.media;
    const sha = key.slice(id.length + 1, key.lastIndexOf(':'));
    return (await getThumb(sha)) ?? (video ? undefined : await readVaultFile(path));
  },
});

function keyOf(clip: Pick<Clip, 'id' | 'media'>, kind: ImageKind): string {
  return kind === 'image' ? `${clip.id}:${clip.media.sha256}:image` : `${clip.id}:viewport`;
}

export function acquireImage(clip: Pick<Clip, 'id' | 'media'>, kind: ImageKind): Promise<string | undefined> {
  const key = keyOf(clip, kind);
  paths.set(key, clip.media.path);
  return pool.acquire(key);
}

export function releaseImage(clip: Pick<Clip, 'id' | 'media'>, kind: ImageKind): void {
  pool.release(keyOf(clip, kind));
}

export function dropImages(id: string): void {
  pool.drop(`${id}:`);
  for (const key of paths.keys()) if (key.startsWith(`${id}:`)) paths.delete(key);
}

/** The untouched media file (still queued, or in the vault), or undefined when it can't be read. */
export async function originalFile(clip: Pick<Clip, 'id' | 'media'>): Promise<Blob | undefined> {
  return (await getOutbox(clip.id))?.media ?? (await readVaultFile(clip.media.path));
}
