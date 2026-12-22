import { describe, expect, it } from 'vitest';
import type { Clip, ClipVectors } from './types';
import { SEMANTIC_FLOOR, cosine, search, similarTo, tokenize } from './search';

const DIM = 8;

function item(id: string, over: Partial<Clip> = {}, source: Partial<NonNullable<Clip['source']>> = {}): Clip {
  return {
    id,
    kind: 'element',
    createdAt: 0,
    updatedAt: 0,
    note: '',
    media: { path: `Clips/${id}.webp`, sha256: '00', size: 1, width: 1, height: 1 },
    source: { url: `https://example.com/${id}`, title: '', domain: 'example.com', ...source },
    content: '',
    ...over,
  };
}

/** A `file` clip: no source, titled by its file name. */
function file(id: string, path: string, over: Partial<Clip> = {}): Clip {
  return item(id, { kind: 'file', source: undefined, media: { path, sha256: '00', size: 1, width: 1, height: 1 }, ...over });
}

/** Unit vector pointing mostly along `axis`, with a share `mix` of axis+1. */
function unit(axis: number, mix = 0): Float32Array {
  const v = new Float32Array(DIM);
  v[axis % DIM] = Math.sqrt(1 - mix * mix);
  v[(axis + 1) % DIM] = mix;
  return v;
}

/** A unit vector with cosine `c` to unit(0). */
function atCosine(c: number): Float32Array {
  const v = new Float32Array(DIM);
  v[0] = c;
  v[7] = Math.sqrt(1 - c * c);
  return v;
}

function vec(id: string, visual: Float32Array, meaning: Float32Array): ClipVectors {
  return { id, fingerprint: 'f', state: 'done', model: 'm', visual, meaning };
}

const ids = (r: { id: string }[]) => r.map((x) => x.id);

describe('cosine', () => {
  it('is the dot product', () => {
    expect(cosine(unit(0), unit(0))).toBeCloseTo(1);
    expect(cosine(unit(0), unit(1))).toBeCloseTo(0);
  });
});

describe('similarTo', () => {
  const target = vec('t', unit(0), unit(0));
  const all = [
    target,
    vec('same', unit(0), unit(0)),
    vec('looks', unit(0), unit(3)),
    vec('about', unit(3), unit(0)),
    vec('neither', unit(3), unit(3)),
  ];

  it('excludes itself and ranks best first, blending both vectors', () => {
    const r = similarTo(target, all);
    expect(ids(r)).not.toContain('t');
    expect(r[0]!.id).toBe('same');
    expect(r[0]!.score).toBeCloseTo(1);
    expect(ids(r.slice(1, 3)).sort()).toEqual(['about', 'looks']);
    expect(r[1]!.score).toBeCloseTo(0.5);
    expect(r.at(-1)!.id).toBe('neither');
  });

  it('respects the limit', () => {
    expect(similarTo(target, all, 2)).toHaveLength(2);
  });

  it('skips vectors of another size', () => {
    const odd = vec('odd', new Float32Array(4), new Float32Array(4));
    expect(ids(similarTo(target, [...all, odd]))).not.toContain('odd');
  });
});

describe('tokenize', () => {
  it('case-folds, strips accents and punctuation', () => {
    expect(tokenize('  Café-Crème, GitHub.com! ')).toEqual(['cafe', 'creme', 'github', 'com']);
    expect(tokenize(' ,. ')).toEqual([]);
  });
});

describe('search: keywords', () => {
  const items = [
    item('note', { note: 'Colour palette ideas' }),
    item('title', {}, { title: 'A colour study' }),
    item('content', { content: 'Somewhere deep in the text: colour.' }),
    item('gh1', {}, { domain: 'github.com', url: 'https://github.com/a/b', title: 'a/b' }),
    item('gh2', { content: 'Hosted on github, mirrored elsewhere' }),
    item('none', { note: 'unrelated' }),
  ];

  it('returns nothing for an empty query', () => {
    expect(search('', items, [])).toEqual([]);
    expect(search('  ', items, [], unit(0))).toEqual([]);
  });

  it('weights note > title > content', () => {
    expect(ids(search('colour', items, []))).toEqual(['note', 'title', 'content']);
  });

  it('finds domain-only queries, domain above content mentions', () => {
    expect(ids(search('github', items, []))).toEqual(['gh1', 'gh2']);
    expect(ids(search('github.com', items, []))[0]).toBe('gh1');
  });

  it('prefix-matches the last token only', () => {
    expect(ids(search('colo', items, []))).toEqual(['note', 'title', 'content']);
    // "colo" isn't a whole word mid-query, so only "palette" counts there.
    const mid = search('colo palette', items, [])[0]!;
    const end = search('palette colo', items, [])[0]!;
    expect(mid.id).toBe('note');
    expect(end.id).toBe('note');
    expect(end.score).toBeGreaterThan(mid.score);
  });

  it('ranks an exact word above a prefix', () => {
    const r = search('pal', [item('exact', { content: 'pal' }), item('prefix', { content: 'palette' })], []);
    expect(ids(r)).toEqual(['exact', 'prefix']);
  });

  it('needs most words of a multi-word query', () => {
    const a = item('a', { note: 'red running shoes' });
    const b = item('b', { note: 'red car' });
    expect(ids(search('red running shoes', [a, b], []))).toEqual(['a']);
  });

  it('matches element context and URL path', () => {
    const a = item('a', { context: { kind: 'button', label: 'button “Subscribe”', text: '', headings: ['Pricing'] } });
    const b = item('b', {}, { url: 'https://example.com/docs/subscribe' });
    expect(ids(search('pricing', [a, b], []))).toEqual(['a']);
    expect(ids(search('subscribe', [a, b], []))).toEqual(['a', 'b']);
  });

  it('finds file clips by name and folder, but not by generated names alone', () => {
    const poster = file('poster', 'moodboard/Brutalist/Swiss_poster.jpg');
    const camera = file('camera', 'Trips/IMG_2034.JPG');
    const capture = item('capture', {}, { title: 'Moodboard tips' });
    expect(ids(search('swiss poster', [poster, camera, capture], []))).toEqual(['poster']);
    // Title beats folder.
    expect(ids(search('moodboard', [poster, camera, capture], []))).toEqual(['capture', 'poster']);
    expect(ids(search('brutalist', [poster, camera], []))).toEqual(['poster']);
    expect(ids(search('img 2034', [poster, camera], []))).toEqual(['camera']);
    // Captures aren't found by the vault folder they were saved to.
    expect(ids(search('clips', [capture], []))).toEqual([]);
  });

  it('re-indexes a file clip when it is renamed or moved', () => {
    const a = file('f', 'old/Poster.jpg');
    expect(ids(search('flyer', [a], []))).toEqual([]);
    expect(ids(search('flyer', [{ ...a, media: { ...a.media, path: 'old/Flyer.jpg' } }], []))).toEqual(['f']);
    expect(ids(search('new', [{ ...a, media: { ...a.media, path: 'new/Flyer.jpg' } }], []))).toEqual(['f']);
  });

  it('re-indexes an item when it changes', () => {
    const a = item('a', { note: 'before', updatedAt: 1 });
    expect(ids(search('after', [a], []))).toEqual([]);
    const changed = { ...a, note: 'after', updatedAt: 2 };
    expect(ids(search('after', [changed], []))).toEqual(['a']);
  });
});

describe('search: hybrid', () => {
  const items = [item('kw', { note: 'moodboard' }), item('close'), item('near'), item('junk'), item('gone')];
  const q = unit(0);
  const vectors = [
    vec('kw', unit(5), atCosine(0.55)),
    vec('close', unit(5), atCosine(0.8)),
    vec('near', unit(5), atCosine(0.75)),
    vec('junk', unit(5), atCosine(SEMANTIC_FLOOR - 0.05)),
    vec('deleted', unit(5), atCosine(0.95)), // not in items
  ];

  it('keeps keyword hits, adds strong semantic matches, drops junk', () => {
    const r = ids(search('moodboard', items, vectors, q));
    expect(r).toContain('kw');
    expect(r).toContain('close');
    expect(r).toContain('near');
    expect(r).not.toContain('junk');
    expect(r).not.toContain('deleted');
  });

  it('drops semantic matches far below the best', () => {
    const v = [vec('close', unit(5), atCosine(0.9)), vec('near', unit(5), atCosine(0.7))];
    expect(ids(search('zzz', items, v, q))).toEqual(['close']);
  });

  it('ranks items found both ways first', () => {
    const v = [vec('kw', unit(5), atCosine(0.8)), vec('close', unit(5), atCosine(0.85))];
    expect(ids(search('moodboard', items, v, q))).toEqual(['kw', 'close']);
  });
});

describe('search: speed', () => {
  it('handles 10k items quickly', () => {
    const words = ['alpha', 'beta', 'gamma', 'delta', 'github', 'design', 'colour', 'type', 'grid', 'shoes'];
    const items: Clip[] = [];
    const vectors: ClipVectors[] = [];
    for (let i = 0; i < 10_000; i++) {
      const w = (k: number) => words[(i * 7 + k) % words.length];
      items.push(
        item(String(i), { note: i % 5 ? '' : `${w(1)} note`, content: `${w(2)} ${w(3)} `.repeat(300) }, { title: `${w(0)} ${i}` }),
      );
      const m = new Float32Array(768).map(() => Math.random() - 0.5);
      let n = 0;
      for (const x of m) n += x * x;
      vectors.push(vec(String(i), m, m.map((x) => x / Math.sqrt(n))));
    }
    const q = vectors[0]!.meaning;
    search('warm up', items, vectors, q); // builds the keyword index once
    const start = performance.now();
    const r = search('design gr', items, vectors, q);
    similarTo(vectors[1]!, vectors);
    const ms = performance.now() - start;
    expect(r.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(500);
  });
});
