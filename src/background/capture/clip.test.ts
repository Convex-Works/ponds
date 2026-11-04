import { describe, expect, it } from 'vitest';
import { buildClip, mergeMeta, pageOf, type ClipInput } from './clip';

const createdAt = new Date(2026, 10, 3, 10).getTime();
const image = { type: 'image/webp', sha256: 'a'.repeat(64), size: 1234, width: 640, height: 480 };
const source = { url: 'https://linear.app/pricing', title: 'Pricing – Linear', domain: 'linear.app' };
const input: ClipInput = { id: 'c1', kind: 'element', createdAt, note: '  Nice toggle ', tabTitle: 'Pricing – Linear', source, image };

describe('buildClip', () => {
  it('names the file after the tab title and describes the image', () => {
    const clip = buildClip(input);
    expect(clip).toEqual({
      id: 'c1',
      kind: 'element',
      createdAt,
      updatedAt: createdAt,
      note: 'Nice toggle',
      image: { path: 'Clips/2026-11-03 Pricing – Linear.webp', sha256: image.sha256, size: 1234, width: 640, height: 480 },
      source,
      content: '',
    });
  });

  it('takes the extension from the image type', () => {
    const clip = buildClip({ ...input, kind: 'image', image: { ...image, type: 'image/jpeg' }, imageUrl: 'https://cdn.example/hero.jpg' });
    expect(clip.image.path).toBe('Clips/2026-11-03 Pricing – Linear.jpg');
    expect(clip.imageUrl).toBe('https://cdn.example/hero.jpg');
  });

  it('falls back to a saved image’s file name, then the site', () => {
    const untitled = { ...input, kind: 'image' as const, tabTitle: '' };
    expect(buildClip({ ...untitled, imageUrl: 'https://cdn.example/a/blue%20chair.png' }).image.path).toBe(
      'Clips/2026-11-03 blue chair.webp',
    );
    expect(buildClip({ ...untitled, imageUrl: 'https://cdn.example/IMG_2034.jpg' }).image.path).toBe('Clips/2026-11-03 linear.app.webp');
    expect(buildClip({ ...untitled, imageUrl: 'data:' }).image.path).toBe('Clips/2026-11-03 linear.app.webp');
  });

  it('leaves out fields that are not there', () => {
    const clip = buildClip({ ...input, anchor: undefined, context: undefined });
    expect(Object.keys(clip)).not.toContain('anchor');
    expect(Object.keys(clip)).not.toContain('capture');
  });

  it('refuses a type it has no extension for', () => {
    expect(() => buildClip({ ...input, image: { ...image, type: 'image/svg+xml' } })).toThrow();
  });
});

describe('pageOf', () => {
  it('drops www. and falls back to the URL as title', () => {
    expect(pageOf({ url: 'https://www.are.na/x', favIconUrl: 'https://are.na/f.ico' })).toEqual({
      url: 'https://www.are.na/x',
      title: 'https://www.are.na/x',
      domain: 'are.na',
      favicon: 'https://are.na/f.ico',
    });
  });
});

describe('mergeMeta', () => {
  it('takes Defuddle’s fields but keeps the URL, domain and the tab’s favicon', () => {
    const page = { ...source, favicon: 'https://linear.app/tab.ico' };
    const merged = mergeMeta(page, {
      url: 'https://other.example',
      title: ' Pricing ',
      domain: 'other.example',
      favicon: 'https://linear.app/meta.ico',
      author: 'Linear',
      description: '',
    });
    expect(merged).toEqual({ ...page, title: 'Pricing', author: 'Linear' });
  });
});
