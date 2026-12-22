// Putting a new clip in the outbox. The background does it for what it
// captures, the offscreen document for recordings (a Blob can't be sent to the
// background); each passes its own way to have the vault written.

import { queueClip } from '@/shared/db';
import { emit } from '@/shared/messages';
import { sha256 } from '@/shared/sha256';
import type { Clip } from '@/shared/types';
import { buildClip, type ClipInput } from './clip';

/** Everything but the media file, which `addToOutbox` describes. */
export type Draft = Omit<ClipInput, 'media'>;

/** A video gives its `duration` in seconds and, when there is one, a WebP `poster` (else the offscreen document makes it). */
export interface QueuedMedia {
  blob: Blob;
  width: number;
  height: number;
  duration?: number;
  poster?: Blob;
}

/** Hashes the media, puts the clip in the outbox, tells open pages, then calls `kick` to have it written. */
export async function addToOutbox(draft: Draft, media: QueuedMedia, kick: () => unknown, viewport?: Blob): Promise<Clip> {
  const { blob, width, height, duration, poster } = media;
  const clip = buildClip({ ...draft, media: { type: blob.type, sha256: await sha256(blob), size: blob.size, width, height, duration } });
  await queueClip({ id: clip.id, clip, media: blob, ...(poster ? { poster } : {}), ...(viewport ? { viewport } : {}), queuedAt: Date.now() });
  emit('event/clips', { ids: [clip.id] });
  void kick();
  return clip;
}
