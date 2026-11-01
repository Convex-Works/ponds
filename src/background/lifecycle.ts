import { browser } from 'wxt/browser';

/** Install/update handling: opens onboarding on first install. Nothing on update yet. */
export function setupLifecycle(): void {
  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason !== 'install') return;
    void browser.tabs.create({ url: browser.runtime.getURL('/onboarding.html') });
  });
}
