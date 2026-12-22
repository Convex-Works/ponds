import { describe, expect, it } from 'vitest';
import { buildClip, mergeMeta, pageOf, type ClipInput } from './clip';

const createdAt = new Date(2026, 10, 3, 10).getTime();
const media = { type: 'image/webp', sha256: 'a'.repeat(64), size: 1234, width: 640, height: 480 };
const source = { url: 'https://linear.app/pricing', title: 'Pricing – Linear', domain: 'linear.app' };
const input: ClipInput = { id: 'c1', kind: 'element', createdAt, note: '  Nice toggle ', tabTitle: 'Pricing – Linear', source, media };

describe('buildClip', () => {
  it('names the file after the tab title and describes the image', () => {
    const clip = buildClip(input);
    expect(clip).toEqual({
      id: 'c1',
      kind: 'element',
      createdAt,
      updatedAt: createdAt,
      note: 'Nice toggle',
      media: { path: 'Clips/2026-11-03 Pricing – Linear.webp', sha256: media.sha256, size: 1234, width: 640, height: 480 },
      source,
      content: '',
    });
  });

  it('takes the extension from the image type', () => {
    const clip = buildClip({ ...input, kind: 'image', media: { ...media, type: 'image/jpeg' }, mediaUrl: 'https://cdn.example/hero.jpg' });
    expect(clip.media.path).toBe('Clips/2026-11-03 Pricing – Linear.jpg');
    expect(clip.mediaUrl).toBe('https://cdn.example/hero.jpg');
  });

  it('keeps a video’s duration with its file', () => {
    const clip = buildClip({ ...input, kind: 'video', media: { ...media, type: 'video/mp4', duration: 4.2 } });
    expect(clip.media).toMatchObject({ path: 'Clips/2026-11-03 Pricing – Linear.mp4', duration: 4.2 });
    expect(Object.keys(buildClip(input).media)).not.toContain('duration');
  });

  it('falls back to a saved image’s file name, then the site', () => {
    const untitled = { ...input, kind: 'image' as const, tabTitle: '' };
    expect(buildClip({ ...untitled, mediaUrl: 'https://cdn.example/a/blue%20chair.png' }).media.path).toBe(
      'Clips/2026-11-03 blue chair.webp',
    );
    expect(buildClip({ ...untitled, mediaUrl: 'https://cdn.example/IMG_2034.jpg' }).media.path).toBe('Clips/2026-11-03 linear.app.webp');
    expect(buildClip({ ...untitled, mediaUrl: 'data:' }).media.path).toBe('Clips/2026-11-03 linear.app.webp');
  });

  it('leaves out fields that are not there', () => {
    const clip = buildClip({ ...input, anchor: undefined, context: undefined });
    expect(Object.keys(clip)).not.toContain('anchor');
    expect(Object.keys(clip)).not.toContain('capture');
  });

  it('refuses a type it has no extension for, and a video without its duration', () => {
    expect(() => buildClip({ ...input, media: { ...media, type: 'image/svg+xml' } })).toThrow();
    expect(() => buildClip({ ...input, kind: 'video', media: { ...media, type: 'video/mp4' } })).toThrow();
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
