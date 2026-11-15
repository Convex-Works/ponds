// A clip's media bytes for the embedding queue (offscreen document).

import { isVideoClip } from '../shared/clip';
import { getOutbox, getThumb } from '../shared/db';
import type { Clip } from '../shared/types';
import { readVaultFile } from './client';

/**
 * The clip's file: the queued bytes while it is in the outbox, else an
 * image's display copy (smaller, already decodable), else the file in the
 * vault. A video's display copy is only its poster, so a video is always the
 * file itself. Undefined when none can be read now (vault locked, file
 * missing or an iCloud placeholder); the caller tries again later.
 */
export async function clipMediaBlob(clip: Clip): Promise<Blob | undefined> {
  const queued = (await getOutbox(clip.id))?.media;
  if (queued) return queued;
  return (isVideoClip(clip) ? undefined : await getThumb(clip.media.sha256)) ?? (await readVaultFile(clip.media.path));
}
