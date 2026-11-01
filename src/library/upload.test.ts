import { describe, expect, it } from 'vitest';
import { countImages, titleFromFileName } from './upload';
import { fitWithin, imageTypeOf, needsDisplayCopy } from '../shared/image';
import { fileSummary, itemLabel, sourceLabel } from './format';

describe('titleFromFileName', () => {
  it.each([
    ['concrete-planter_moodboard.jpg', 'concrete-planter moodboard'],
    ['Barbican conservatory.png', 'Barbican conservatory'],
    ['logo v2.final.webp', 'logo v2.final'],
  ])('keeps meaningful names: %s', (name, title) => expect(titleFromFileName(name)).toBe(title));

  it.each([
    'IMG_2034.JPG',
    'IMG_20261101_184512.jpg',
    'DSC00012.jpg',
    'PXL_20261101_101010123.jpg',
    'Screenshot 2026-11-01 at 19.21.56.png',
    'Screen Shot 2024-03-02 at 10.11.12 AM.png',
    '0caeb8c4-5ff6-4fa5-b454-56e56d521aa5.png',
    '20261101_184512.jpg',
    'image.png',
    'download (3).jpg',
    'WhatsApp Image 2026-10-01 at 12.00.00.jpeg',
  ])('drops generated names: %s', (name) => expect(titleFromFileName(name)).toBe(''));
});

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

describe('upload labels', () => {
  const upload = { kind: 'upload' as const, note: '', page: { title: '', domain: '' }, file: { fileName: 'IMG_2034.JPG' } };
  it('falls back to the file name when there is no title', () => expect(itemLabel(upload)).toBe('IMG_2034.JPG'));
  it('says Upload instead of a domain', () => expect(sourceLabel(upload)).toBe('Upload'));
  it('summarises the file', () => expect(fileSummary(4032, 3024, 3_250_000, 'JPEG')).toBe('4032 × 3024 · 3.1 MB · JPEG'));
});
