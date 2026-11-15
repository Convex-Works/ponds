import { describe, expect, it } from 'vitest';
import type { Clip } from '../shared/types';
import { clipLabel, folderOf, formatBytes, formatDuration, formatCount, formatNumber, formatShortcut, shortcutKeys, isMacPlatform, relativeTime, sourceLabel } from './format';

describe('formatShortcut', () => {
  it('spells the manifest default for macOS', () => {
    expect(formatShortcut('MacCtrl+Period', true)).toBe('⌃ .');
  });
  it('spaces out glyphs Chrome returns on macOS', () => {
    expect(formatShortcut('⌃.', true)).toBe('⌃ .');
    expect(formatShortcut('⇧⌘Y', true)).toBe('⇧ ⌘ Y');
  });
  it('uses Ctrl + elsewhere', () => {
    expect(formatShortcut('Ctrl+Period', false)).toBe('Ctrl + .');
    expect(formatShortcut('Ctrl+.', false)).toBe('Ctrl + .');
    expect(formatShortcut('Ctrl+Shift+K', false)).toBe('Ctrl + Shift + K');
  });
  it('lists keys one by one', () => {
    expect(shortcutKeys('MacCtrl+Period', true)).toEqual(['⌃', '.']);
    expect(shortcutKeys('Ctrl+Period', false)).toEqual(['Ctrl', '.']);
  });
  it('is empty when nothing is bound', () => {
    expect(formatShortcut('', true)).toBe('');
    expect(formatShortcut(undefined, false)).toBe('');
  });
});

describe('relativeTime', () => {
  const now = Date.UTC(2026, 10, 1, 12);
  it('says just now for the last few seconds', () => {
    expect(relativeTime(now - 10e3, now)).toBe('just now');
  });
  it('counts minutes, hours, days', () => {
    expect(relativeTime(now - 5 * 60e3, now)).toBe('5 minutes ago');
    expect(relativeTime(now - 3 * 3600e3, now)).toBe('3 hours ago');
    expect(relativeTime(now - 24 * 3600e3, now)).toBe('yesterday');
    expect(relativeTime(now - 14 * 24 * 3600e3, now)).toBe('2 weeks ago');
  });
});

const image = { path: 'Clips/2026-11-03 A page.webp', sha256: 'a'.repeat(64), size: 1, width: 1, height: 1 };
const page: Pick<Clip, 'kind' | 'note' | 'source' | 'media' | 'context'> = {
  kind: 'element',
  note: '',
  source: { url: 'https://example.com', title: 'A page', domain: 'example.com' },
  media: image,
};
const file = (path: string) => ({ kind: 'file' as const, note: '', media: { ...image, path } });

describe('clipLabel', () => {
  it('prefers the note, then the title, then what was picked, then the file name', () => {
    expect(clipLabel({ ...page, note: ' Nice nav ' })).toBe('Nice nav');
    expect(clipLabel(page)).toBe('A page');
    const untitled = { ...page, source: { url: 'https://x.org', title: '', domain: 'x.org' } };
    expect(clipLabel({ ...untitled, context: { kind: 'button', label: 'button “Go”', text: '', headings: [] } })).toBe('button “Go”');
    expect(clipLabel(untitled)).toBe('2026-11-03 A page.webp');
  });
  it('titles image files by their name, keeping generated names as they are', () => {
    expect(clipLabel(file('moodboard/concrete_planter.jpg'))).toBe('concrete planter');
    expect(clipLabel(file('IMG_2034.JPG'))).toBe('IMG_2034.JPG');
  });
});

describe('sourceLabel', () => {
  it('names the site for clips from a page', () => expect(sourceLabel(page)).toBe('example.com'));
  it('names the folder an image file is in', () => {
    expect(sourceLabel(file('moodboard/2024/a.jpg'))).toBe('2024');
    expect(sourceLabel(file('a.jpg'))).toBe('Library folder');
  });
});

describe('folderOf', () => {
  it('is the path without the file name', () => {
    expect(folderOf('moodboard/2024/a.jpg')).toBe('moodboard/2024');
    expect(folderOf('a.jpg')).toBe('');
  });
});

describe('formatBytes', () => {
  it('rounds to MB or GB', () => {
    expect(formatBytes(312 * 1024 * 1024)).toBe('312 MB');
    expect(formatBytes(1.25 * 1024 * 1024 * 1024)).toBe('1.3 GB');
  });
});

describe('isMacPlatform', () => {
  it('reads the platform', () => {
    expect(isMacPlatform({ userAgent: '', platform: 'MacIntel' })).toBe(true);
    expect(isMacPlatform({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', platform: '' })).toBe(false);
  });
});

describe('formatCount', () => {
  it('uses the given locale for the number and picks singular or plural', () => {
    expect(formatCount(1, 'image', 'images', 'en')).toBe('1 image');
    expect(formatCount(5000, 'image', 'images', 'en')).toBe('5,000 images');
    expect(formatCount(5000, 'image', 'images', 'de')).toBe('5.000 images');
    expect(formatNumber(1234567, 'de')).toBe('1.234.567');
  });
});

describe('formatDuration', () => {
  it.each([
    [0.3, '0:01'],
    [12.4, '0:12'],
    [245, '4:05'],
    [3723, '1:02:03'],
  ])('%s seconds is %s', (seconds, text) => expect(formatDuration(seconds)).toBe(text));
});
