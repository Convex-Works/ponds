// Ranking for search and "similar items". Pure functions over items and
// vectors, so the library can run them without the model.
// Implemented by the embedding work; signatures are the contract.

import type { Item, ItemVectors } from './types';

export interface Ranked {
  id: string;
  score: number;
}

/** Cosine similarity of two L2-normalised vectors (a dot product). */
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}

/**
 * Items most like `target`, best first, excluding itself. Mixes visual and
 * meaning similarity.
 */
export function similarTo(target: ItemVectors, all: ItemVectors[], limit = 60): Ranked[] {
  void target;
  void all;
  void limit;
  return []; // TODO(embedding)
}

/**
 * Hybrid search: keyword matching over note, title, domain, element text and
 * page content, merged with meaning-vector similarity when `queryVector` is
 * given. Best first.
 */
export function search(query: string, items: Item[], vectors: ItemVectors[], queryVector?: ArrayLike<number>): Ranked[] {
  void query;
  void items;
  void vectors;
  void queryVector;
  return []; // TODO(embedding)
}
