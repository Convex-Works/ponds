// Ranking for search and "similar clips". Pure functions over clips and
// vectors, so the library can run them without the model.

import { clipTitle } from './clip';
import type { Clip, ClipVectors } from './types';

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

// ── similar clips ──

/**
 * Weights for "similar clips". Even split to start: visual finds look-alikes
 * (same layout, palette, kind of thing), meaning finds the same topic. The
 * meaning vector already contains the image, so 0.5/0.5 leans a little
 * towards looks overall, which suits a visual-first library.
 */
export const SIMILAR_WEIGHTS = { visual: 0.5, meaning: 0.5 } as const;

/**
 * Clips most like `target`, best first, excluding itself. Mixes visual and
 * meaning similarity.
 */
export function similarTo(target: ClipVectors, all: ClipVectors[], limit = 60): Ranked[] {
  const ranked: Ranked[] = [];
  const dims = target.meaning.length;
  for (const other of all) {
    if (other.id === target.id || other.meaning.length !== dims || other.visual.length !== target.visual.length) continue;
    const score =
      SIMILAR_WEIGHTS.visual * cosine(target.visual, other.visual) +
      SIMILAR_WEIGHTS.meaning * cosine(target.meaning, other.meaning);
    ranked.push({ id: other.id, score });
  }
  return top(ranked, limit);
}

// ── search ──

/** Keyword field weights: what the user wrote counts most, page body least. */
export const FIELD_WEIGHTS = {
  note: 6,
  title: 4,
  context: 3, // element label, text, alt, headings
  domain: 2.5,
  site: 2, // site name, author, URL path; for files their path (folder names)
  description: 1.5,
  content: 1,
} as const;
type Field = keyof typeof FIELD_WEIGHTS;
const FIELDS = Object.keys(FIELD_WEIGHTS) as Field[];

/** Only the start of long pages is searched by keyword (keeps the index small and fast). */
export const KEYWORD_CONTENT_CHARS = 10_000;

/**
 * Semantic matches without a keyword hit must clear both: an absolute floor
 * and a margin below the best match. EmbeddingGemma 2 scores unrelated
 * query/document pairs around 0.5–0.6 and related ones 0.7+, so a fixed floor
 * alone either lets junk through or drops everything for vague queries.
 */
export const SEMANTIC_FLOOR = 0.62;
export const SEMANTIC_MARGIN = 0.08;
/** At most this many semantic-only results. */
export const SEMANTIC_LIMIT = 200;
/** Reciprocal rank fusion constant (the usual 60). */
const RRF_K = 60;

/**
 * Hybrid search: keyword matching over note, title, domain, element text,
 * file path and page content, merged with meaning-vector similarity when
 * `queryVector` is given. Only `clips` are returned. Best first.
 */
export function search(query: string, clips: Clip[], vectors: ClipVectors[], queryVector?: ArrayLike<number>): Ranked[] {
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];
  const phrase = tokens.join(' ');

  // Keyword ranking.
  const keyword: Ranked[] = [];
  for (const clip of clips) {
    const score = keywordScore(indexOf(clip), tokens, phrase);
    if (score > 0) keyword.push({ id: clip.id, score });
  }
  keyword.sort(byScore);

  if (!queryVector) return keyword;

  // Semantic ranking over the meaning vectors of the given clips.
  const live = new Set<string>();
  for (const clip of clips) live.add(clip.id);
  const semantic: Ranked[] = [];
  for (const v of vectors) {
    if (!live.has(v.id) || v.meaning.length !== queryVector.length) continue;
    semantic.push({ id: v.id, score: cosine(queryVector, v.meaning) });
  }
  semantic.sort(byScore);

  // Fuse. Keyword hits always stay; semantic-only hits must be strong.
  const best = semantic[0]?.score ?? 0;
  const cutoff = Math.max(SEMANTIC_FLOOR, best - SEMANTIC_MARGIN);
  const fused = new Map<string, number>();
  keyword.forEach((r, rank) => fused.set(r.id, 1 / (RRF_K + rank + 1)));
  let extra = 0;
  semantic.forEach((r, rank) => {
    const known = fused.get(r.id);
    if (known !== undefined) {
      // Count semantic support for keyword hits only where it means something.
      if (r.score >= SEMANTIC_FLOOR) fused.set(r.id, known + 1 / (RRF_K + rank + 1));
    } else if (r.score >= cutoff && extra < SEMANTIC_LIMIT) {
      extra++;
      fused.set(r.id, 1 / (RRF_K + rank + 1));
    }
  });

  const ranked: Ranked[] = [];
  for (const [id, score] of fused) ranked.push({ id, score });
  return ranked.sort(byScore);
}

// ── keyword matching ──

/** Per field: sorted unique tokens (binary search for exact and prefix) and the words in order (phrases). */
interface FieldIndex {
  tokens: string[];
  text: string;
}
type ClipIndex = Record<Field, FieldIndex>;

/**
 * Built once per clip version, so typing a query only does lookups. Keyed by
 * id rather than object, so reloading the clip list doesn't rebuild it. Edits
 * bump `updatedAt`; the fields the index is built from that can change
 * without it are checked too: the image path (a rename or move found by a
 * scan; file titles come from it), the page title and the content length.
 */
interface CachedIndex {
  updatedAt: number;
  note: string;
  path: string;
  title: string | undefined;
  contentLength: number;
  index: ClipIndex;
}
const indexes = new Map<string, CachedIndex>();
const MAX_INDEXES = 50_000;

function indexOf(clip: Clip): ClipIndex {
  const c = indexes.get(clip.id);
  if (
    c &&
    c.updatedAt === clip.updatedAt &&
    c.note === clip.note &&
    c.path === clip.image.path &&
    c.title === clip.source?.title &&
    c.contentLength === clip.content.length
  ) {
    return c.index;
  }
  if (indexes.size >= MAX_INDEXES) indexes.clear();
  const index = buildIndex(clip);
  indexes.set(clip.id, {
    updatedAt: clip.updatedAt,
    note: clip.note,
    path: clip.image.path,
    title: clip.source?.title,
    contentLength: clip.content.length,
    index,
  });
  return index;
}

function buildIndex(clip: Clip): ClipIndex {
  const c = clip.context;
  const source = clip.source;
  let urlPath = '';
  if (source) {
    try {
      const url = new URL(source.url);
      urlPath = `${url.pathname} ${url.search}`;
    } catch {
      // not a URL
    }
  }
  // A file's folders are how its owner sorted it ("moodboard/brutalist"); the
  // full name also covers names too generic to make a title (IMG_2034).
  const filePath = clip.kind === 'file' ? clip.image.path : '';
  const raw: Record<Field, string> = {
    note: clip.note,
    title: clipTitle(clip),
    context: c ? [c.label, c.text, c.alt ?? '', ...c.headings].join(' ') : '',
    domain: source?.domain ?? '',
    site: [source?.site ?? '', source?.author ?? '', urlPath, filePath].join(' '),
    description: source?.description ?? '',
    content: clip.content.slice(0, KEYWORD_CONTENT_CHARS),
  };
  const index = {} as ClipIndex;
  for (const field of FIELDS) {
    const words = split(fold(raw[field]));
    index[field] = { tokens: [...new Set(words)].sort(), text: words.join(' ') };
  }
  return index;
}

/**
 * Sum over query tokens of the best field weight that token matches in.
 * Every token but the last must match a whole word; the last may be a
 * prefix (search as you type), at a discount. Partial matches are scaled by
 * coverage squared, and multi-word queries need at least half the words.
 */
function keywordScore(index: ClipIndex, tokens: string[], phrase: string): number {
  let sum = 0;
  let matched = 0;
  const last = tokens.length - 1;
  tokens.forEach((token, i) => {
    let best = 0;
    for (const field of FIELDS) {
      const weight = FIELD_WEIGHTS[field];
      if (weight <= best) continue;
      const found = find(index[field].tokens, token, i === last);
      if (found === 'exact') best = weight;
      else if (found === 'prefix') best = Math.max(best, weight * 0.7);
    }
    if (best > 0) matched++;
    sum += best;
  });
  if (matched === 0) return 0;
  const coverage = matched / tokens.length;
  if (tokens.length > 1 && coverage < 0.5) return 0;

  // The whole query as written, in a short field.
  if (tokens.length > 1) {
    if (index.note.text.includes(phrase)) sum += FIELD_WEIGHTS.note;
    else if (index.title.text.includes(phrase)) sum += FIELD_WEIGHTS.title;
  }
  return sum * coverage * coverage;
}

/** Exact or (optionally) prefix match in a sorted token list. */
function find(sorted: string[], token: string, allowPrefix: boolean): 'exact' | 'prefix' | null {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! < token) lo = mid + 1;
    else hi = mid;
  }
  const at = sorted[lo];
  if (at === undefined) return null;
  if (at === token) return 'exact';
  return allowPrefix && at.startsWith(token) ? 'prefix' : null;
}

/** Lowercase, no diacritics. */
function fold(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
}

function split(folded: string): string[] {
  return folded.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

export function tokenize(query: string): string[] {
  return split(fold(query));
}

// ── helpers ──

function byScore(a: Ranked, b: Ranked): number {
  return b.score - a.score;
}

function top(ranked: Ranked[], limit: number): Ranked[] {
  ranked.sort(byScore);
  if (ranked.length > limit) ranked.length = Math.max(0, limit);
  return ranked;
}
