// Runs in X's own page, because only there can a script see what X's web app
// receives. It watches and changes nothing: posts from timelines are remembered
// here, since saying "bookmark this" tells X only the post's id, and the rest
// goes to x-watch by `postMessage`. Registered by background/x.ts.

import { parseTimeline, type XPost } from '@/x/timeline';

const REMEMBERED_POSTS = 2000;
// What X's web app calls these, in its current version and the one before.
const BOOKMARK_ADDED = new Set(['bookmarkStateAddMutation', 'CreateBookmark']);
const BOOKMARK_LISTS = new Set(['bookmarkSearchQuery', 'bookmarkCollectionQuery', 'Bookmarks', 'BookmarkFolderTimeline', 'BookmarkSearchTimeline']);

export default defineContentScript({
  registration: 'runtime',
  world: 'MAIN',
  noScriptStartedPostMessage: true,
  main() {
    const posts = new Map<string, XPost>();

    function publish(message: Record<string, unknown>): void {
      window.postMessage({ channel: 'ponds:x', ...message }, location.origin);
    }

    function operationOf(url: string): string | undefined {
      try {
        const { hostname, pathname } = new URL(url, location.href);
        return /(^|\.)x\.com$/.test(hostname) ? /^\/(?:i\/api\/)?graphql\/[^/]+\/(\w+)$/.exec(pathname)?.[1] : undefined;
      } catch {
        return undefined;
      }
    }

    function bookmarked(requestBody: unknown): void {
      const variables = JSON.parse(String(requestBody))?.variables;
      const post = posts.get(variables?.tweetId ?? variables?.tweet_id);
      if (post) publish({ type: 'bookmarked', post });
    }

    function timeline(operation: string, status: number, body: unknown): void {
      const { posts: found, end, recognized } = parseTimeline(body);
      for (const post of found) {
        posts.delete(post.id); // back in at the newest end
        posts.set(post.id, post);
      }
      for (const oldest of posts.keys()) {
        if (posts.size <= REMEMBERED_POSTS) break;
        posts.delete(oldest);
      }
      if (!BOOKMARK_LISTS.has(operation)) return;
      const ok = status >= 200 && status < 300;
      const error = !ok ? (status === 429 ? 'X’s rate limit was reached. Try again later.' : `X answered with an error (${status}).`) : recognized ? undefined : 'X sent something Ponds couldn’t read.';
      publish({ type: 'page', posts: found, end, ...(error ? { error } : {}) });
    }

    /** Never lets a failure here reach X's own code. */
    async function observe(operation: string, requestBody: unknown, status: number, read: () => Promise<unknown>): Promise<void> {
      try {
        if (BOOKMARK_ADDED.has(operation)) {
          if (status >= 200 && status < 300) bookmarked(await requestBody);
        } else {
          timeline(operation, status, await read().catch(() => null));
        }
      } catch (error) {
        console.debug('[ponds] could not read an X response', error);
      }
    }

    const nativeFetch = window.fetch;
    window.fetch = async function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const operation = operationOf(input instanceof Request ? input.url : String(input));
      const requestBody = operation && BOOKMARK_ADDED.has(operation) ? (init?.body ?? (input instanceof Request ? input.clone().text() : undefined)) : undefined;
      const response = await nativeFetch.call(window, input, init);
      if (operation) void observe(operation, requestBody, response.status, () => response.clone().json());
      return response;
    };

    const urls = new WeakMap<XMLHttpRequest, string>();
    const nativeOpen = XMLHttpRequest.prototype.open as (this: XMLHttpRequest, ...args: unknown[]) => void;
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: unknown[]): void {
      urls.set(this, String(args[1]));
      nativeOpen.apply(this, args);
    };
    const nativeSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null): void {
      const operation = operationOf(urls.get(this) ?? '');
      if (operation) {
        this.addEventListener(
          'loadend',
          () => void observe(operation, body, this.status, async () => (this.responseType === 'json' ? this.response : JSON.parse(this.responseText))),
          { once: true },
        );
      }
      nativeSend.call(this, body);
    };
  },
});
