import { browser } from 'wxt/browser';

/** A page's favicon from Chrome's own cache (`favicon` permission): no request to the site. */
export function faviconUrl(pageUrl: string, size = 32): string {
  // Chrome serves this path itself; WXT's typed paths don't know it.
  const url = new URL('/_favicon/', browser.runtime.getURL('/'));
  url.searchParams.set('pageUrl', pageUrl);
  url.searchParams.set('size', String(size));
  return url.toString();
}
