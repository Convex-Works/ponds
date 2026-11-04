// Runs on x.com once an X feature is on (background/x.ts): passes on what
// x-bridge sees, and scrolls the tab a sync opened so X loads the next page.

import { request } from '@/shared/messages';

/** A gentle pace, and small steps, so X's list keeps loading rather than skipping ahead. */
const SCROLL_MS = 3000;

export default defineContentScript({
  registration: 'runtime',
  noScriptStartedPostMessage: true,
  main() {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.origin !== location.origin || event.data?.channel !== 'ponds:x') return;
      const { type, post, posts, end, error } = event.data;
      const sent =
        type === 'bookmarked'
          ? request('x/bookmarked', { to: 'background', post })
          : type === 'page'
            ? request('x/page', { to: 'background', posts, end, error })
            : undefined;
      sent?.catch(() => {}); // Ponds was reloaded: this page has to be, too.
    });

    async function follow(): Promise<void> {
      if (!(await request('x/tick', { to: 'background' }))) return;
      window.scrollBy({ top: Math.max(500, Math.round(innerHeight * 0.85)), behavior: 'instant' });
      setTimeout(() => void follow().catch(() => {}), SCROLL_MS);
    }
    void follow().catch(() => {});
  },
});
