import { describe, expect, it } from 'vitest';
import { countImages, fileClip } from './upload';
import { fitWithin, imageTypeOf, needsDisplayCopy } from '../shared/image';
import { fileSummary } from './format';

describe('imageTypeOf', () => {
  it('trusts a known MIME type', () => expect(imageTypeOf({ type: 'image/webp', name: 'x' })).toBe('image/webp'));
  it('rejects types Chrome cannot decode', () => {
    expect(imageTypeOf({ type: 'image/heic', name: 'a.heic' })).toBeUndefined();
    expect(imageTypeOf({ type: 'image/svg+xml', name: 'a.svg' })).toBeUndefined();
    expect(imageTypeOf({ type: 'application/pdf', name: 'a.pdf' })).toBeUndefined();
  });
  it('falls back to the extension when the type is missing', () => {
    expect(imageTypeOf({ type: '', name: 'photo.JPG' })).toBe('image/jpeg');
    expect(imageTypeOf({ type: '', name: 'notes.txt' })).toBeUndefined();
  });
});

describe('countImages', () => {
  it('counts image files only', () => {
    const items = [
      { kind: 'file', type: 'image/png' },
      { kind: 'file', type: 'image/heic' },
      { kind: 'file', type: 'application/pdf' },
      { kind: 'string', type: 'text/uri-list' },
      { kind: 'file', type: 'image/jpeg' },
    ];
    expect(countImages(items)).toBe(2);
  });
});

describe('fitWithin', () => {
  it('scales the longest edge down', () => expect(fitWithin(4032, 3024, 2048)).toEqual({ width: 2048, height: 1536 }));
  it('handles portrait', () => expect(fitWithin(3000, 6000, 2048)).toEqual({ width: 1024, height: 2048 }));
  it('never scales up', () => expect(fitWithin(800, 600, 2048)).toEqual({ width: 800, height: 600 }));
});

describe('needsDisplayCopy', () => {
  it('copies big, heavy or awkward originals only', () => {
    expect(needsDisplayCopy('image/jpeg', 500_000, 1600, 1200)).toBe(false);
    expect(needsDisplayCopy('image/jpeg', 500_000, 4032, 3024)).toBe(true);
    expect(needsDisplayCopy('image/png', 8_000_000, 1800, 1800)).toBe(true);
    expect(needsDisplayCopy('image/bmp', 100_000, 200, 200)).toBe(true);
  });
});

describe('fileClip', () => {
  const hash = { sha256: 'b'.repeat(64), width: 4032, height: 3024 };
  it('adds the file under Clips with its own name', () => {
    const clip = fileClip({ name: 'Barbican conservatory.jpeg', size: 3_250_000 }, 'image/jpeg', hash, 1000);
    expect(clip).toMatchObject({
      kind: 'file',
      createdAt: 1000,
      updatedAt: 1000,
      note: '',
      content: '',
      media: { path: 'Clips/Barbican conservatory.jpg', sha256: hash.sha256, size: 3_250_000, width: 4032, height: 3024 },
    });
    expect(clip.source).toBeUndefined();
  });
  it('makes unsafe names safe', () => {
    expect(fileClip({ name: 'a/b:c?.png', size: 1 }, 'image/png', hash, 1).media.path).toBe('Clips/a b c.png');
  });
  it('gives each clip its own time-ordered id', () => {
    const a = fileClip({ name: 'a.png', size: 1 }, 'image/png', hash, 1000);
    const b = fileClip({ name: 'a.png', size: 1 }, 'image/png', hash, 2000);
    expect(a.id).not.toBe(b.id);
    expect(a.id < b.id).toBe(true);
  });
});

describe('fileSummary', () => {
  it('summarises the file', () => expect(fileSummary(4032, 3024, 3_250_000, 'JPEG')).toBe('4032 × 3024 · 3.1 MB · JPEG'));
});
