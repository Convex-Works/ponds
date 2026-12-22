import { describe, expect, it } from 'vitest';
import { EMBEDDING_DIM } from '../shared/model';
import { cosine } from '../shared/search';
import type { Clip, ClipVectors } from '../shared/types';
import { alternativePath, ClipFormatError, icloudOriginal, newClipPath, parseClip, parseVectors, safeFileName, serializeClip, serializeVectors, validPath } from './format';

const clip: Clip = {
  id: '0193f2a0-0000-7000-8000-000000000000',
  kind: 'element',
  createdAt: Date.parse('2026-11-03T10:00:00.000Z'),
  updatedAt: Date.parse('2026-11-03T10:05:00.000Z'),
  note: 'Nice toggle',
  media: { path: 'Clips/a.webp', sha256: 'a'.repeat(64), size: 10, width: 4, height: 3 },
  source: { url: 'https://linear.app/pricing', title: 'Pricing', domain: 'linear.app' },
  capture: { viewport: { width: 8, height: 6, dpr: 2 }, crop: { x: 1, y: 1, width: 4, height: 3 }, selection: null },
  content: 'page text',
};

describe('clip.json', () => {
  it('round-trips a clip, without its page text', () => {
    const text = serializeClip(clip);
    expect(JSON.parse(text).content).toBeUndefined();
    const { content: _, ...record } = clip;
    expect(parseClip(text).clip).toEqual(record);
  });

  it('round-trips a video with its duration', () => {
    const video: Clip = { ...clip, kind: 'recording', capture: undefined, media: { ...clip.media, path: 'Clips/a.mp4', duration: 12.5 } };
    const { content: _, capture: __, ...record } = video;
    expect(parseClip(serializeClip(video)).clip).toEqual(record);
  });

  it('gives an image no duration', () => {
    const raw = JSON.parse(serializeClip(clip));
    expect(parseClip(JSON.stringify({ ...raw, media: { ...raw.media, duration: 3 } })).clip.media).toEqual(clip.media);
  });

  it('reads a record from Ponds 0.1.0 and writes it with the current names', () => {
    const { media, ...rest } = JSON.parse(serializeClip({ ...clip, mediaUrl: 'https://example.com/a.png' }));
    const { mediaUrl, ...old } = rest;
    const { clip: parsed, raw } = parseClip(JSON.stringify({ ...old, image: media, imageUrl: mediaUrl, tags: ['blue'] }));
    expect(parsed).toMatchObject({ media: clip.media, mediaUrl: 'https://example.com/a.png' });
    expect(JSON.parse(serializeClip(parsed, raw))).toEqual({ ...rest, media, tags: ['blue'] });
  });

  it('keeps fields it does not know', () => {
    const raw = { ...JSON.parse(serializeClip(clip)), tags: ['blue'], 'x-other-app': { rating: 4 } };
    const { clip: parsed, raw: kept } = parseClip(JSON.stringify(raw));
    const again = JSON.parse(serializeClip({ ...parsed, note: 'Changed' }, kept));
    expect(again).toMatchObject({ note: 'Changed', tags: ['blue'], 'x-other-app': { rating: 4 } });
  });

  it.each([
    ['not JSON', '{'],
    ['another format', JSON.stringify({ format: 'other', version: 1 })],
    ['a newer version', serializeClip(clip).replace('"version": 1', '"version": 2')],
    ['a path leaving the vault', serializeClip({ ...clip, media: { ...clip.media, path: '../x.webp' } })],
    ['a bad hash', serializeClip({ ...clip, media: { ...clip.media, sha256: 'xyz' } })],
    ['a video without a duration', serializeClip({ ...clip, media: { ...clip.media, path: 'Clips/a.webm' } })],
    ['an unknown kind', serializeClip(clip).replace('"element"', '"gif"')],
  ])('rejects %s', (_, text) => expect(() => parseClip(text)).toThrow(ClipFormatError));
});

describe('names', () => {
  it('validates vault paths', () => {
    expect(validPath('Clips/a.webp')).toBe(true);
    for (const bad of ['', '/a', 'a//b', './a', 'a/../b', 'a\\b']) expect(validPath(bad)).toBe(false);
  });

  it('makes safe file names', () => {
    expect(safeFileName('Pricing / Linear: plans?')).toBe('Pricing Linear plans');
    expect(safeFileName('.hidden...')).toBe('hidden');
    expect(safeFileName('CON')).toBe('CON clip');
  });

  it('never cuts an emoji in half', () => {
    const name = safeFileName(`${'a'.repeat(79)}😀 tail`);
    expect(name).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(name.endsWith('😀') || name === 'a'.repeat(79)).toBe(true);
  });

  it('dates new clip paths and suffixes taken ones', () => {
    const at = new Date(2026, 10, 3, 12).getTime();
    expect(newClipPath('Pricing – Linear', at, 'webp')).toBe('Clips/2026-11-03 Pricing – Linear.webp');
    expect(newClipPath('', at, 'png')).toBe('Clips/2026-11-03 Clip.png');
    expect(alternativePath('Clips/a.webp', 2)).toBe('Clips/a 2.webp');
  });

  it('recognises iCloud placeholders', () => {
    expect(icloudOriginal('.Photo.jpg.icloud')).toBe('Photo.jpg');
    expect(icloudOriginal('Photo.jpg')).toBeUndefined();
  });
});

describe('vectors.json', () => {
  const random = () => {
    const v = Float32Array.from({ length: EMBEDDING_DIM }, () => Math.random() - 0.5);
    const norm = Math.hypot(...v);
    return v.map((x) => x / norm);
  };
  const vectors: ClipVectors = { id: 'c1', fingerprint: 'model|hash|text', state: 'done', model: 'model', visual: random(), meaning: random() };

  it('keeps vectors as good as exact, in whole numbers', () => {
    const text = serializeVectors(vectors);
    const read = parseVectors(text)!;
    expect(read).toMatchObject({ id: 'c1', fingerprint: 'model|hash|text', state: 'done', model: 'model' });
    expect(cosine(read.visual, vectors.visual)).toBeCloseTo(1, 3);
    expect(cosine(read.meaning, vectors.meaning)).toBeCloseTo(1, 3);
    expect(JSON.parse(text).visual.every(Number.isInteger)).toBe(true);
  });

  it('refuses what it can’t use', () => {
    const json = JSON.parse(serializeVectors(vectors));
    for (const bad of ['', '{', 'null', ...[{ version: 2 }, { format: 'x' }, { id: 1 }, { visual: [1, 2] }, { meaning: json.meaning.map(() => 0) }, { meaning: json.meaning.map(String) }].map((over) => JSON.stringify({ ...json, ...over }))]) {
      expect(parseVectors(bad)).toBeUndefined();
    }
  });
});
