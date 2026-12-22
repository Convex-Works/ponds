// Injected on demand (activeTab) when the user presses the shortcut or picks
// "Select on page". Running it again while selection mode is on turns it off,
// and while recording stops and saves the recording.
// The return value of `main()` reaches the background through
// `scripting.executeScript`.

import { startSelector, type Selector } from '@/selector/selector';

declare global {
  interface Window {
    /** The running selector. Injections share the isolated world, so a re-run sees it. */
    __pondsSelector?: Selector;
  }
}

export default defineContentScript({
  registration: 'runtime',
  // Don't announce ourselves to the page with window.postMessage.
  noScriptStartedPostMessage: true,
  main(): 'started' | 'stopped' | 'unsupported' {
    const previous = window.__pondsSelector;
    if (previous?.stopRecording()) return 'stopped';
    if (previous) {
      const wasActive = previous.active;
      previous.destroy();
      // A second press closes selection mode; during the "Saved" toast it starts again.
      if (wasActive) return 'stopped';
    }
    // The built-in PDF viewer, SVG and XML documents: nothing to pick from.
    if (document.contentType === 'application/pdf' || !document.body || !(document.documentElement instanceof HTMLElement)) {
      return 'unsupported';
    }
    const selector = startSelector(() => {
      if (window.__pondsSelector === selector) window.__pondsSelector = undefined;
    });
    window.__pondsSelector = selector;
    return 'started';
  },
});
