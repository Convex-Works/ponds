// What a clip's search vectors were computed from. Stored with every index
// entry (shared/types.ts IndexEntry); a clip needs indexing again when its
// current fingerprint differs. Pure.
//
// Shape: `<model key>|<image sha256>|<prompt hash>`. The part after the model
// key is the clip's `contentDigest`, so a changed clip can be noticed before
// the model is loaded (its key is only known then).

import type { Clip } from '../shared/types';
import { meaningPrompt } from './input';

export function fingerprint(modelKey: string, clip: Clip): string {
  return `${modelKey}|${contentDigest(clip)}`;
}

/** The fingerprint without the model: image bytes and the text the model sees. */
export function contentDigest(clip: Clip): string {
  return `${clip.media.sha256}|${fnv1a(meaningPrompt(clip))}`;
}

/** Whether `stored` was computed from this clip as it is now, by any model. */
export function sameContent(stored: string, clip: Clip): boolean {
  return stored.endsWith(`|${contentDigest(clip)}`);
}

/**
 * 32-bit FNV-1a over UTF-16 code units, as 8 hex digits. Only ever compared
 * with the same clip's previous prompt, so its collision rate doesn't matter;
 * being fast and stable across sessions does.
 */
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
