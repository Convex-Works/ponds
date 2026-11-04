// Opening one of Ponds' own pages from the background or the popup.

import { browser, type PublicPath } from 'wxt/browser';

/**
 * Focuses the tab already showing `path` (e.g. `/library.html`), or opens one.
 * With a `hash`, the page is (re)opened on it; without, an open tab is left as it is.
 */
export async function openExtensionPage(path: Extract<PublicPath, `${string}.html`>, hash?: string): Promise<void> {
  const base = browser.runtime.getURL(path);
  const url = hash ? `${base}${hash}` : base;
  // getContexts sees our own pages without the `tabs` permission.
  const contexts = await browser.runtime
    .getContexts({ contextTypes: ['TAB'] })
    .catch(() => [] as Browser.runtime.ExtensionContext[]);
  const open = contexts.find((context) => context.tabId >= 0 && context.documentUrl?.split('#')[0] === base);
  if (open) {
    const tab = await browser.tabs.update(open.tabId, hash ? { active: true, url } : { active: true });
    if (tab?.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
    return;
  }
  await browser.tabs.create({ url });
}
