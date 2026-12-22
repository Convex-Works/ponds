// Runs on x.com once an X feature is on (background/x.ts): passes on what
// x-bridge sees and shows what came of it, and scrolls the tab a sync opened
// so X loads the next page.

import { browser } from 'wxt/browser';
import { on, request, type XSync } from '@/shared/messages';
import { clippedStatus, syncStatus } from '@/x/status';
import { initialBookmarks, type XPost, type XTimeline } from '@/x/timeline';
import { showToast, type Toast, type ToastContent } from '@/x/toast';

/** A gentle pace: each step can cost X one page. */
const SCROLL_MS = 3000;
/** X has sent nothing for this long with the end of its list on screen: signed out, or rate limited. */
const STALL_MS = 60_000;

/** X lists scroll the window or a panel, and load more as their end comes near. Works for either, and for any row height. */
function scrollToEnd(): void {
  for (let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2); el; el = el.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTo({ top: el.scrollHeight, behavior: 'instant' });
  }
  window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
}

export default defineContentScript({
  registration: 'runtime',
  noScriptStartedPostMessage: true,
  main() {
    let lastPage = Date.now();
    let firstPage: XTimeline | undefined;
    let syncToast: Toast | undefined;

    function showSync(sync: XSync): void {
      const running = sync.state === 'running';
      const content: ToastContent = {
        ...syncStatus(sync),
        busy: running && !sync.paused,
        closable: !running,
        action: running
          ? { label: 'Stop', run: () => request('x/sync/stop', { to: 'background' }) }
          : { label: 'Open library', run: () => request('library/open', { to: 'background' }) },
      };
      if (syncToast) syncToast.update(content);
      else syncToast = showToast(content);
    }

    async function acknowledge(post: XPost | undefined): Promise<void> {
      const text = post?.text ?? '';
      const first = post?.media[0]?.url;
      const image = first && `${first}?name=small`;
      const toast = showToast({ title: 'Clipping…', detail: text, image, busy: true });
      const clipped = await request('x/bookmarked', { to: 'background', post }).catch(() => undefined);
      if (clipped === null) return toast.dismiss();
      const status = clippedStatus(clipped ?? { saved: 0, failed: 1 }, text);
      const clipId = clipped?.clipId;
      toast.update({
        ...status,
        image,
        ms: status.tone ? 7000 : 4000,
        ...(clipId ? { action: { label: 'View', run: () => request('library/open', { to: 'background', clipId }) } } : {}),
      });
    }

    window.addEventListener('message', (event) => {
      if (event.source !== window || event.origin !== location.origin || event.data?.channel !== 'ponds:x') return;
      const { type, post, posts, end, unreadable, error } = event.data;
      if (type === 'bookmarked') void acknowledge(post);
      if (type === 'page') {
        void request('x/page', { to: 'background', posts, end, unreadable, error })
          .catch(() => {}) // Ponds was reloaded: this page has to be, too.
          .finally(() => (lastPage = Date.now()));
      }
    });

    on('event/x-sync', ({ sync }) => showSync(sync));

    // X loads nothing for a tab that's out of sight, so the clock only runs in front.
    document.addEventListener('visibilitychange', () => (lastPage = Date.now()));

    async function follow(): Promise<void> {
      const hidden = document.hidden;
      const stalled = !hidden && Date.now() - lastPage > STALL_MS;
      const sync = await request('x/tick', { to: 'background', hidden, stalled }).catch(() => undefined);
      // Not a sync's tab, or Ponds was reloaded. No answer at all is the worker restarting: ask again.
      if (sync === null || !browser.runtime?.id) return;
      if (sync) showSync(sync);
      if (sync && firstPage) {
        const { posts, end, unreadable, recognized } = firstPage;
        firstPage = undefined;
        await request('x/page', {
          to: 'background', posts, end, unreadable,
          error: recognized ? undefined : 'Ponds couldn’t read the first page of bookmarks.',
        });
        lastPage = Date.now();
        if (end || !recognized) return;
      }
      if (!hidden) scrollToEnd();
      setTimeout(() => void follow(), SCROLL_MS);
    }
    // X can remove the initial bookmark data before DOMContentLoaded.
    if (['/i/history', '/i/bookmarks'].includes(location.pathname) && document.readyState === 'loading') {
      let script: HTMLScriptElement | undefined;
      const observer = new MutationObserver((changes) => {
        for (const change of changes) {
          for (const node of change.addedNodes) {
            const parent = node instanceof HTMLScriptElement ? node : node.parentElement;
            if (parent instanceof HTMLScriptElement && parent.textContent.includes('bookmark_timeline_v2')) {
              // Keep the node: the HTML parser may still be appending text to it.
              script = parent;
              return observer.disconnect();
            }
          }
        }
      });
      observer.observe(document, { childList: true, subtree: true });
      document.addEventListener('DOMContentLoaded', () => {
        observer.disconnect();
        if (script) firstPage = initialBookmarks(script.textContent);
        void follow();
      }, { once: true });
    } else void follow();
  },
});
