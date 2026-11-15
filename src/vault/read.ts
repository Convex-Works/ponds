// A clip's media bytes for the embedding queue (offscreen document).

import { getOutbox, getThumb } from '../shared/db';
import type { Clip } from '../shared/types';
import { readVaultFile } from './client';

/**
 * The clip's file: the queued bytes while it is in the outbox, else its
 * display copy (smaller, already decodable), else the file in the vault.
 * Undefined when none can be read now (vault locked, file missing or an
 * iCloud placeholder); the caller tries again later.
 */
export async function clipMediaBlob(clip: Clip): Promise<Blob | undefined> {
  return (await getOutbox(clip.id))?.media ?? (await getThumb(clip.media.sha256)) ?? (await readVaultFile(clip.media.path));
}
