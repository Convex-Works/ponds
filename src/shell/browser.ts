// Small browser helpers shared by the popup, onboarding and settings pages.

import { browser } from 'wxt/browser';
import { formatShortcut, isMacPlatform, type FormattedShortcut } from './format';

export const SELECTION_COMMAND = 'start-selection';
export const REPO_URL = 'https://github.com/Convex-Works/ponds';

export const isMac: boolean = isMacPlatform(
  (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent,
);

/** The key bound to "start selection", formatted for this platform. `null` when unbound. */
export async function getSelectionShortcut(): Promise<FormattedShortcut | null> {
  try {
    const commands = await browser.commands.getAll();
    const command = commands.find((c) => c.name === SELECTION_COMMAND);
    return formatShortcut(command?.shortcut, isMac);
  } catch {
    return null;
  }
}

/** Opens Chrome's shortcut page. `chrome://` links can't be plain anchors. */
export function openShortcutSettings(): void {
  openBrowserPage('chrome://extensions/shortcuts');
}

/** Re-reads the shortcut when the page becomes visible again (after the user changed it). */
export function watchShortcut(listener: (shortcut: FormattedShortcut | null) => void): () => void {
  const refresh = () => {
    if (document.visibilityState === 'visible') void getSelectionShortcut().then(listener);
  };
  refresh();
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('focus', refresh);
  return () => {
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener('focus', refresh);
  };
}

/** Opens a `chrome://` page (they can't be plain links). */
export function openBrowserPage(url: string): void {
  void browser.tabs.create({ url });
}
