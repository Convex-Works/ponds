// A clip's image bytes for the embedding queue (offscreen document).

import { getOutbox, getThumb } from '../shared/db';
import type { Clip } from '../shared/types';
import { readVaultFile } from './client';

/**
 * The clip's image: the queued bytes while it is in the outbox, else its
 * display copy (smaller, already decodable), else the file in the vault.
 * Undefined when none can be read now (vault locked, file missing or an
 * iCloud placeholder); the caller tries again later.
 */
export async function clipImageBlob(clip: Clip): Promise<Blob | undefined> {
  return (await getOutbox(clip.id))?.image ?? (await getThumb(clip.image.sha256)) ?? (await readVaultFile(clip.image.path));
}
