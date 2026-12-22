// Computes search vectors for clips that need them, one at a time, in the
// offscreen document. A single loop: kicks while it runs only make it look
// again before it stops.
//
// Vectors live in the clip's folder too (vault/writer.ts writes them), so after
// a reinstall, or when another computer made them, they are taken from there
// and the model isn't needed.
//
// A clip needs indexing when it has no index entry or the entry's
// fingerprint (embedding/fingerprint.ts) differs from the current one. The
// model key is part of the fingerprint but only known once the model is
// loaded, and loading it just to find out costs seconds and GPU memory. So
// until it is loaded, only clips whose own content changed count as work;
// embedding the first of them loads the model, and the next pass also picks
// up clips indexed by another model setup.

import { allIndexEntries, getClip, listClips, putIndexEntry } from '@/shared/db';
import { emit } from '@/shared/messages';
import { modelKey } from '../shared/model';
import type { Clip } from '@/shared/types';
import { clipMediaBlob, clipVectors } from '@/vault/read';
import { fingerprint, sameContent } from './fingerprint';
import { currentModelKey, embedItem, ModelUnavailable, type ClipEmbedding } from './model';

export type QueueProgress = { done: number; total: number } | null;

let running = false;
let again = false;
let progress: QueueProgress = null;
const listeners = new Set<(progress: QueueProgress) => void>();

/** Starts the loop, or asks the running loop to check again when it's done. */
export function kickQueue(): void {
  again = true;
  if (running) return;
  running = true;
  void loop();
}

/**
 * Called while work is pending: `total` clips, `done` of them indexed (or
 * failed) for their current fingerprint. `null` when nothing is pending or
 * the model is unavailable.
 */
export function onProgress(listener: (progress: QueueProgress) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function report(next: QueueProgress): void {
  if (next === null && progress === null) return;
  progress = next;
  for (const listener of listeners) listener(next);
}

async function loop(): Promise<void> {
  try {
    while (again) {
      again = false;
      // Fresh per kick: a kick may mean the vault became readable again.
      const skipped = new Set<string>();
      // After a pass that did something, look again: there may be new clips,
      // or entries from another model setup now that the model's key is known.
      while (await pass(skipped));
    }
  } catch (error) {
    if (!(error instanceof ModelUnavailable)) console.error('[ponds] indexing failed', error);
    // Model unavailable: work stays pending until it loads (offscreen kicks on ready).
  } finally {
    // Before reporting, so a kick from a listener starts a new loop.
    running = false;
    report(null);
  }
}

/**
 * One pass over the clips needing work, oldest first. Returns whether
 * another pass is worth it. Throws ModelUnavailable to stop.
 */
async function pass(skipped: Set<string>): Promise<boolean> {
  const [clips, entries] = await Promise.all([listClips(), allIndexEntries()]);
  const stored = new Map(entries.map((entry) => [entry.id, entry.fingerprint]));
  const key = currentModelKey();
  const work = clips
    .filter((clip) => {
      const existing = stored.get(clip.id);
      if (existing === undefined) return true;
      return key ? existing !== fingerprint(key, clip) : !sameContent(existing, clip);
    })
    .reverse(); // listClips is newest first

  const total = clips.length;
  let done = total - work.length;
  const todo = work.filter((clip) => !skipped.has(clip.id));
  if (todo.length === 0) return false;
  report({ done, total });

  // First what needs no model: it may be missing, or minutes of downloading away.
  const left: Clip[] = [];
  for (const clip of todo) {
    if (await adopt(clip)) report({ done: ++done, total });
    else left.push(clip);
  }

  let more = left.length < todo.length;
  for (const clip of left) {
    const outcome = await indexOne(clip);
    if (outcome === 'indexed') done++;
    if (outcome === 'unreadable') skipped.add(clip.id);
    else more = true; // indexed, or changed meanwhile and worth another look
    report({ done, total });
  }
  return more;
}

/**
 * Takes the vectors from the clip's folder when they fit the clip and the
 * model. Until the model is loaded, either of its precisions will do; if it
 * turns out to be the other one, the next pass sees that.
 */
async function adopt(clip: Clip): Promise<boolean> {
  const vectors = await clipVectors(clip);
  if (!vectors) return false;
  const key = currentModelKey();
  if (!(key ? [key] : [modelKey('fp16'), modelKey('q4')]).includes(vectors.model)) return false;
  const current = await getClip(clip.id);
  if (!current || fingerprint(vectors.model, current) !== vectors.fingerprint) return false;
  await putIndexEntry({ ...vectors, written: true });
  emit('event/clips', { ids: [clip.id] });
  return true;
}

/**
 * Indexes one clip: `indexed` (vectors or a failure stored), `unreadable`
 * (its file can't be read right now) or `changed` (edited or deleted while
 * it was being embedded; nothing stored).
 */
async function indexOne(clip: Clip): Promise<'indexed' | 'unreadable' | 'changed'> {
  let media: Blob | undefined;
  try {
    media = await clipMediaBlob(clip);
  } catch (error) {
    console.warn('[ponds] could not read the media of', clip.id, error);
  }
  if (!media) return 'unreadable'; // vault locked or file not available yet; not a failure

  let result: ClipEmbedding | { key: string; error: string };
  try {
    result = await embedItem(clip, media);
  } catch (error) {
    if (error instanceof ModelUnavailable) throw error;
    console.warn('[ponds] indexing failed for', clip.id, error);
    const key = currentModelKey();
    if (!key) return 'unreadable';
    result = { key, error: error instanceof Error ? error.message : String(error) };
  }

  // Deleted or changed while we worked: don't store vectors for what it was.
  const print = fingerprint(result.key, clip);
  const current = await getClip(clip.id);
  if (!current || fingerprint(result.key, current) !== print) return 'changed';

  await putIndexEntry(
    'error' in result
      ? { id: clip.id, fingerprint: print, state: 'failed', error: result.error }
      : { id: clip.id, fingerprint: print, state: 'done', model: result.key, visual: result.visual, meaning: result.meaning },
  );
  emit('event/clips', { ids: [clip.id] });
  return 'indexed';
}
