// Injected on demand, after the screenshot, to read the page with Defuddle.
// The return value of `main()` is what `scripting.executeScript` resolves with.
//
// Defuddle changes the document it is given (it normalises attributes, swaps
// in <noscript> images, strips scripts), so it gets a clone. On a clone it
// can't use computed styles or flatten shadow roots, and falls back to
// attribute-based checks; that is the price of leaving the page untouched.
// `defuddle/full` is the bundle with Markdown conversion. `parse()` (not
// `parseAsync()`) never fetches anything from third parties.

import Defuddle from 'defuddle/full';
import type { PageExtract, PageMeta } from '@/shared/types';

const MAX_CONTENT = 100_000;

export default defineContentScript({
  registration: 'runtime',
  noScriptStartedPostMessage: true,
  main(): PageExtract | null {
    try {
      const url = location.href;
      const clone = document.cloneNode(true) as Document;
      const result = new Defuddle(clone, { url, markdown: true }).parse();

      const meta: PageMeta = {
        url,
        title: clean(result.title) || document.title || url,
        domain: location.hostname.replace(/^www\./, ''),
      };
      const favicon = absolute(clean(result.favicon), url) ?? absolute(iconLink(), url);
      if (favicon) meta.favicon = favicon;
      for (const key of ['description', 'author', 'published', 'site'] as const) {
        const value = clean(result[key]);
        if (value) meta[key] = value;
      }

      const content = (result.content ?? '').trim();
      return { meta, content: content.length > MAX_CONTENT ? content.slice(0, MAX_CONTENT) : content };
    } catch (error) {
      console.warn('[ponds] extraction failed', error);
      return null;
    }
  },
});

function clean(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function iconLink(): string {
  return document.querySelector<HTMLLinkElement>('link[rel~="icon"][href]')?.getAttribute('href') ?? '/favicon.ico';
}

function absolute(href: string, base: string): string | undefined {
  if (!href) return undefined;
  try {
    const resolved = new URL(href, base);
    return /^(https?|data):$/.test(resolved.protocol) ? resolved.href : undefined;
  } catch {
    return undefined;
  }
}
