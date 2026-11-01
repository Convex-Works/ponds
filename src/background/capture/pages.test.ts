import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: {} }));

const { canCapture } = await import('./pages');

describe('canCapture', () => {
  it('allows ordinary web pages', () => {
    expect(canCapture('https://are.na/')).toBe(true);
    expect(canCapture('http://localhost:3000/a.pdf.html')).toBe(true);
    // Works once the user allows file access; otherwise injection fails and says so.
    expect(canCapture('file:///Users/me/a.html')).toBe(true);
  });

  it.each([
    undefined,
    '',
    'chrome://extensions/',
    'edge://settings',
    'brave://rewards',
    'about:blank',
    'view-source:https://example.com/',
    'chrome-extension://abc/library.html',
    'https://chromewebstore.google.com/detail/x',
    'https://chrome.google.com/webstore/detail/x',
    'https://example.com/paper.pdf',
    'https://example.com/paper.PDF?download=1',
  ])('refuses %s', (url) => {
    expect(canCapture(url)).toBe(false);
  });
});
