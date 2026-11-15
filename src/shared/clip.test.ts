import { describe, expect, it } from 'vitest';
import { baseName, clipTitle, titleFromFileName } from './clip';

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

describe('clipTitle', () => {
  const image = { path: 'moodboard/concrete-planter_moodboard.jpg', sha256: '', size: 0, width: 0, height: 0 };
  it('is the file name for image files', () => expect(clipTitle({ kind: 'file', media: image })).toBe('concrete-planter moodboard'));
  it('is the page title otherwise', () =>
    expect(clipTitle({ kind: 'page', media: image, source: { url: '', title: ' Pricing ', domain: '' } })).toBe('Pricing'));
});

describe('baseName', () => {
  it('is the last path segment', () => {
    expect(baseName('moodboard/a.jpg')).toBe('a.jpg');
    expect(baseName('a.jpg')).toBe('a.jpg');
  });
});
