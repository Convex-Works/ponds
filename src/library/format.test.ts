import { describe, expect, it } from 'vitest';
import { formatBytes, formatShortcut, shortcutKeys, isMacPlatform, itemLabel, relativeTime } from './format';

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

describe('itemLabel', () => {
  const base = { note: '', page: { title: 'A page', domain: 'example.com' } };
  it('prefers the note, then the title, then what was picked', () => {
    expect(itemLabel({ ...base, note: ' Nice nav ' })).toBe('Nice nav');
    expect(itemLabel(base)).toBe('A page');
    expect(itemLabel({ ...base, page: { title: '', domain: 'x.org' }, context: { label: 'button “Go”' } })).toBe('button “Go”');
    expect(itemLabel({ ...base, page: { title: '', domain: 'x.org' } })).toBe('x.org');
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
