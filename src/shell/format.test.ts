import { describe, expect, it } from 'vitest';
import {
  canCaptureUrl,
  displayUrl,
  formatBytes,
  formatPublished,
  formatShortcut,
  percentOf,
  summarizeModel,
} from './format';

describe('formatShortcut', () => {
  it('formats the manifest binding on macOS as Control symbols', () => {
    expect(formatShortcut('MacCtrl+Period', true)).toEqual({ keys: ['⌃', '.'], text: '⌃.' });
  });

  it('formats the manifest binding elsewhere with names', () => {
    expect(formatShortcut('Ctrl+Period', false)).toEqual({ keys: ['Ctrl', '.'], text: 'Ctrl+.' });
  });

  it('reads Chrome’s macOS symbol text', () => {
    expect(formatShortcut('⌃.', true)).toEqual({ keys: ['⌃', '.'], text: '⌃.' });
    expect(formatShortcut('⇧⌘Y', true)).toEqual({ keys: ['⇧', '⌘', 'Y'], text: '⇧⌘Y' });
  });

  it('reads Chrome’s localised text on Windows and Linux', () => {
    expect(formatShortcut('Ctrl+.', false)?.text).toBe('Ctrl+.');
    expect(formatShortcut('Ctrl+Shift+Y', false)?.keys).toEqual(['Ctrl', 'Shift', 'Y']);
  });

  it('treats manifest Ctrl as Command on macOS', () => {
    expect(formatShortcut('Ctrl+Shift+K', true)?.text).toBe('⌘⇧K');
  });

  it('keeps a plus key', () => {
    expect(formatShortcut('Ctrl++', false)?.keys).toEqual(['Ctrl', '+']);
  });

  it('upper-cases single letters and names arrows', () => {
    expect(formatShortcut('Alt+u', false)?.text).toBe('Alt+U');
    expect(formatShortcut('Alt+Up', true)?.text).toBe('⌥↑');
  });

  it('returns null when nothing is bound', () => {
    expect(formatShortcut('', true)).toBeNull();
    expect(formatShortcut(undefined, false)).toBeNull();
    expect(formatShortcut('  ', false)).toBeNull();
  });
});

describe('formatBytes', () => {
  it('uses decimal units', () => {
    expect(formatBytes(0)).toBe('0 MB');
    expect(formatBytes(640_000)).toBe('640 KB');
    expect(formatBytes(412_400_000)).toBe('412 MB');
    expect(formatBytes(1_234_000_000)).toBe('1.2 GB');
    expect(formatBytes(12_340_000_000)).toBe('12 GB');
  });

  it('handles bad input', () => {
    expect(formatBytes(NaN)).toBe('0 MB');
    expect(formatBytes(-5)).toBe('0 MB');
  });
});

describe('percentOf', () => {
  it('floors and clamps', () => {
    expect(percentOf({ loaded: 1, total: 3 })).toBe(33);
    expect(percentOf({ loaded: 5, total: 4 })).toBe(100);
    expect(percentOf({ loaded: 999, total: 1000 })).toBe(99);
  });

  it('is null without a total', () => {
    expect(percentOf(undefined)).toBeNull();
    expect(percentOf({ loaded: 10, total: 0 })).toBeNull();
  });
});

describe('summarizeModel', () => {
  it('describes each state', () => {
    expect(summarizeModel(null).label).toBe('Checking');
    expect(summarizeModel({ state: 'ready' })).toMatchObject({ label: 'Ready', busy: false, problem: false });
    expect(summarizeModel({ state: 'downloading', progress: { loaded: 50, total: 200 } })).toMatchObject({
      label: 'Downloading, 25%',
      percent: 25,
      busy: true,
    });
    expect(summarizeModel({ state: 'downloading' }).label).toBe('Downloading');
    expect(summarizeModel({ state: 'loading' }).busy).toBe(true);
    expect(summarizeModel({ state: 'unsupported' }).problem).toBe(true);
    expect(summarizeModel({ state: 'error', error: 'x' }).problem).toBe(true);
    expect(summarizeModel({ state: 'idle' }).problem).toBe(false);
  });
});

describe('canCaptureUrl', () => {
  it('allows ordinary pages', () => {
    expect(canCaptureUrl('https://are.na/')).toBe(true);
    expect(canCaptureUrl('http://localhost:3000/a')).toBe(true);
    expect(canCaptureUrl('file:///Users/me/page.html')).toBe(true);
  });

  it('refuses browser, extension and store pages', () => {
    expect(canCaptureUrl('chrome://extensions')).toBe(false);
    expect(canCaptureUrl('chrome-extension://abc/library.html')).toBe(false);
    expect(canCaptureUrl('edge://settings')).toBe(false);
    expect(canCaptureUrl('about:blank')).toBe(false);
    expect(canCaptureUrl('view-source:https://a.com')).toBe(false);
    expect(canCaptureUrl('https://chromewebstore.google.com/detail/x')).toBe(false);
    expect(canCaptureUrl('https://chrome.google.com/webstore/detail/x')).toBe(false);
    expect(canCaptureUrl('https://example.com/paper.PDF')).toBe(false);
  });

  it('refuses missing or broken URLs', () => {
    expect(canCaptureUrl(undefined)).toBe(false);
    expect(canCaptureUrl('')).toBe(false);
    expect(canCaptureUrl('not a url')).toBe(false);
  });
});

describe('displayUrl', () => {
  it('drops scheme, www and trailing slash', () => {
    expect(displayUrl('https://www.are.na/')).toBe('are.na');
    expect(displayUrl('https://are.na/blocks/123?x=1')).toBe('are.na/blocks/123?x=1');
  });

  it('cuts long URLs in the middle', () => {
    const out = displayUrl('https://example.com/' + 'a'.repeat(80) + '/end', 30);
    expect(out).toHaveLength(30);
    expect(out).toContain('…');
    expect(out.startsWith('example.com/')).toBe(true);
    expect(out.endsWith('/end')).toBe(true);
  });
});

describe('formatPublished', () => {
  it('formats ISO dates', () => {
    expect(formatPublished('2025-03-12', 'en-GB')).toBe('12 March 2025');
    expect(formatPublished('2025-03-12T10:00:00Z', 'en-GB')).toMatch(/March 2025/);
  });

  it('keeps free text', () => {
    expect(formatPublished('Spring 2024')).toBe('Spring 2024');
    expect(formatPublished(undefined)).toBe('');
  });
});
