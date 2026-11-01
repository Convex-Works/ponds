// Which pages Ponds can run on, and how it says when it can't.

import { browser } from 'wxt/browser';

const BROWSER_PAGES = /^(chrome|chrome-extension|chrome-search|chrome-untrusted|devtools|edge|brave|opera|vivaldi|about|view-source|extension|data|blob|javascript):/i;
const STORES = [
  /^https:\/\/chromewebstore\.google\.com\//i,
  /^https:\/\/chrome\.google\.com\/webstore/i,
  /^https:\/\/microsoftedge\.microsoft\.com\/addons/i,
];
const PDF = /\.pdf(?:$|[?#])/i;

/**
 * Whether a tab's URL is one Chromium won't let an extension script, or one
 * where picking elements makes no sense (the built-in PDF viewer). `file:`
 * pages are allowed: they work when the user has enabled file access, and
 * injection fails (and says so) when not.
 */
export function canCapture(url: string | undefined): boolean {
  if (!url) return false;
  if (BROWSER_PAGES.test(url)) return false;
  if (STORES.some((store) => store.test(url))) return false;
  if (PDF.test(url)) return false;
  return true;
}

const shown = new Map<number, { timer: ReturnType<typeof setTimeout>; title: string }>();

/**
 * Says "can't capture here" without extra permissions: a `×` badge on the
 * toolbar button and a tooltip, for a few seconds, on that tab only.
 */
export async function cantCaptureHere(tabId: number | undefined): Promise<void> {
  const action = browser.action;
  const title = "Ponds can't capture this page";
  try {
    const key = tabId ?? -1;
    const previous = shown.get(key);
    clearTimeout(previous?.timer);
    const restoreTitle = previous?.title ?? (await action.getTitle({ tabId }));
    await Promise.all([
      action.setBadgeText({ tabId, text: '×' }),
      action.setBadgeBackgroundColor({ tabId, color: '#111111' }),
      action.setBadgeTextColor({ tabId, color: '#ffffff' }),
      action.setTitle({ tabId, title }),
    ]);
    const timer = setTimeout(() => {
      shown.delete(key);
      void action.setBadgeText({ tabId, text: '' }).catch(() => {});
      void action.setTitle({ tabId, title: restoreTitle }).catch(() => {});
    }, 4000);
    shown.set(key, { timer, title: restoreTitle });
  } catch {
    // The tab may have closed in the meantime.
  }
}
