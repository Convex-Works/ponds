// Clipping from X: a post as it is bookmarked, and syncing all of them.
//
// Ponds has no site access by default. Turning either feature on asks for x.com
// (`X_ACCESS`), and only then do two scripts run there: x-bridge sees X's own
// traffic in the page, and x-watch passes what matters here. Nothing is ever
// requested from X; the sync opens the bookmarks page and scrolls it, so the
// site itself asks for each page. Pictures come from pbs.twimg.com and, with
// videos on, MP4 files from video.twimg.com, which answers the extension's
// origin with no site access.

import { browser } from 'wxt/browser';
import { getVaultConfig, listClips } from '@/shared/db';
import { emit, emitToTab, handle, type XClipped, type XSync } from '@/shared/messages';
import { uuidv7 } from '@/shared/ids';
import { MAX_VIDEO_BYTES, videoTypeOf } from '@/shared/media';
import { getSettings, watchSettings } from '@/shared/settings';
import { probeVideo } from '@/shared/video';
import { renderCard } from '@/x/card';
import { clipKey, missingClips, postSource, videoFile, X_ACCESS } from '@/x/post';
import type { XMedia, XPost } from '@/x/timeline';
import { queue, vaultOrOnboarding } from './capture';
import { fetchImage } from './capture/fetch-image';

/** X sends this on to wherever bookmarks live now (`/i/history`). */
const BOOKMARKS = 'https://x.com/i/bookmarks';
const SCRIPT_IDS = ['x-bridge', 'x-watch'];
const SYNC_KEY = 'xSync';
const IDLE: XSync = { state: 'idle', read: 0, saved: 0, failed: 0 };
/** Long enough for MAX_VIDEO_BYTES on a slow connection. */
const VIDEO_TIMEOUT_MS = 120_000;

// Handlers overlap, and each reads then writes the sync or the library.
let tail: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = tail.then(task);
  tail = run.catch(() => {});
  return run;
}

export function setupX(): void {
  handle('background', {
    'x/bookmarked': ({ post }) => serial(() => clipBookmarked(post)),
    'x/page': (page, sender) => serial(() => syncPage(page, sender.tab?.id)),
    'x/tick': ({ hidden, stalled }, sender) => serial(() => tick(sender.tab?.id, hidden, stalled)),
    'x/sync/status': () => readSync(),
    'x/sync/start': () => serial(startSync),
    'x/sync/stop': () =>
      serial(async () => {
        const sync = await readSync();
        return sync.state === 'running' ? finish(sync, 'stopped') : sync;
      }),
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    void serial(async () => {
      const sync = await readSync();
      if (sync.state === 'running' && sync.tabId === tabId) await finish(sync, 'stopped');
    });
  });

  watchSettings(() => void serial(updateScripts));
  void serial(updateScripts);
}

/** The scripts run on x.com only while something needs them and access is still granted. */
async function updateScripts(): Promise<void> {
  try {
    const [settings, sync] = await Promise.all([getSettings(), readSync()]);
    const wanted = (settings.clipXBookmarks || sync.state === 'running') && (await browser.permissions.contains(X_ACCESS));
    const running = (await browser.scripting.getRegisteredContentScripts({ ids: SCRIPT_IDS })).length > 0;
    if (wanted === running) return;
    if (!wanted) return await browser.scripting.unregisterContentScripts({ ids: SCRIPT_IDS });
    const page = { matches: ['https://x.com/*'], runAt: 'document_start' as const };
    await browser.scripting.registerContentScripts([
      { ...page, id: 'x-bridge', js: ['content-scripts/x-bridge.js'], world: 'MAIN' },
      { ...page, id: 'x-watch', js: ['content-scripts/x-watch.js'] },
    ]);
  } catch (error) {
    console.warn('[ponds] could not update the X scripts', error);
  }
}

// ── Clipping ────────────────────────────────────────────────────────────

/** The full-size picture, or X's default size where there is no original. */
async function fetchMedia(url: string) {
  return (await fetchImage(`${url}?name=orig`)) ?? (await fetchImage(url));
}

/** The MP4 at `url` as it is. Throws when it can't be fetched, isn't a video or is over MAX_VIDEO_BYTES. */
async function fetchVideo(url: string): Promise<Blob> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VIDEO_TIMEOUT_MS);
  try {
    const response = await fetch(url, { credentials: 'omit', cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (Number(response.headers.get('content-length') ?? 0) > MAX_VIDEO_BYTES) throw new Error('Too large');
    const blob = await response.blob();
    const type = videoTypeOf({ type: blob.type.startsWith('video/') ? blob.type : '', name: new URL(url).pathname });
    if (!type || !blob.size || blob.size > MAX_VIDEO_BYTES) throw new Error(`Not a video Ponds takes (${blob.type}, ${blob.size} bytes)`);
    return blob.type === type ? blob : new Blob([blob], { type });
  } finally {
    clearTimeout(timer);
  }
}

/** A post's video saved whole, with its still as the poster; undefined to save the still instead. */
async function fetchPostVideo(media: XMedia) {
  const url = media.video && videoFile(media.video);
  if (!url) return;
  try {
    const [blob, still] = await Promise.all([fetchVideo(url), fetchImage(media.url)]);
    return { url, blob, ...(await probeVideo(blob)), ...(still ? { poster: still.blob } : {}) };
  } catch (error) {
    console.warn('[ponds] could not fetch a video, saving its still', url, error);
  }
}

/** Saves what's missing from `posts`, and says how many clips were saved and how many couldn't be. */
async function clipPosts(posts: XPost[]): Promise<XClipped> {
  const [{ clipXVideos }, clips] = await Promise.all([getSettings(), listClips()]);
  const known = new Set(clips.map(clipKey));
  const result: XClipped = { saved: 0, failed: 0 };
  for (const post of posts) {
    const source = postSource(post);
    for (const media of missingClips(post, known)) {
      try {
        const video = clipXVideos && media ? await fetchPostVideo(media) : undefined;
        const file = video ?? (media ? await fetchMedia(media.url) : await renderCard(post));
        if (!file) throw new Error(`Couldn't fetch ${media?.url}`);
        const now = Date.now();
        const clip = await queue(
          {
            id: uuidv7(now),
            kind: video ? 'video' : media ? 'image' : 'page',
            createdAt: now,
            note: '',
            tabTitle: source.title,
            source,
            content: post.text,
            ...(media ? { mediaUrl: video?.url ?? media.url } : {}),
            context: { kind: 'post', label: `post by @${post.handle}`, text: '', headings: [], ...(media?.alt ? { alt: media.alt } : {}) },
          },
          file,
        );
        result.saved++;
        result.clipId ??= clip.id;
        if (video) result.longestVideo = Math.max(result.longestVideo ?? 0, video.duration);
      } catch (error) {
        console.warn('[ponds] could not clip a post', source.url, error);
        result.failed++;
      }
    }
  }
  return result;
}

async function clipBookmarked(post: XPost | undefined): Promise<XClipped | null> {
  if (!(await getSettings()).clipXBookmarks) return null;
  return post && (await getVaultConfig()) ? clipPosts([post]) : { saved: 0, failed: 1 };
}

// ── Sync ────────────────────────────────────────────────────────────────

async function readSync(): Promise<XSync> {
  return ((await browser.storage.session.get(SYNC_KEY))[SYNC_KEY] as XSync | undefined) ?? IDLE;
}

async function writeSync(sync: XSync, tabId = sync.tabId): Promise<XSync> {
  await browser.storage.session.set({ [SYNC_KEY]: sync });
  emit('event/x-sync', { sync });
  if (tabId !== undefined) emitToTab(tabId, 'event/x-sync', { sync });
  return sync;
}

async function startSync(): Promise<XSync> {
  const current = await readSync();
  if (current.state === 'running' || !(await vaultOrOnboarding())) return current;
  // Known before it navigates, so the first page can't arrive ahead of it. The
  // tab comes to the front: X only loads more of a list when it's on screen.
  const tab = await browser.tabs.create({ url: 'about:blank', active: true });
  const sync = await writeSync({ ...IDLE, state: 'running', tabId: tab.id });
  await updateScripts();
  await browser.tabs.update(tab.id!, { url: BOOKMARKS });
  return sync;
}

// The tab stays, showing how it ended (or what went wrong, like a sign-in).
async function finish(sync: XSync, state: 'done' | 'stopped' | 'failed', error?: string): Promise<XSync> {
  const { tabId, paused: _, ...rest } = sync;
  const finished = await writeSync({ ...rest, state, ...(error ? { error } : {}) }, tabId);
  await updateScripts();
  return finished;
}

async function syncPage(page: { posts: XPost[]; end: boolean; error?: string }, tabId: number | undefined): Promise<void> {
  const sync = await readSync();
  if (sync.state !== 'running' || sync.tabId !== tabId) return;
  if (page.error) {
    await finish(sync, 'failed', page.error);
    return;
  }
  const { saved, failed } = await clipPosts(page.posts);
  const next = await writeSync({ ...sync, read: sync.read + page.posts.length, saved: sync.saved + saved, failed: sync.failed + failed });
  if (page.end) await finish(next, 'done');
}

/** Asked by each X page as it loads, then every few seconds by the one a sync is scrolling: only that one gets an answer. */
async function tick(tabId: number | undefined, hidden: boolean, stalled: boolean): Promise<XSync | null> {
  const sync = await readSync();
  if (sync.state !== 'running' || sync.tabId !== tabId) return null;
  if (stalled) {
    await finish(sync, 'failed', 'X stopped sending bookmarks. Check you’re signed in, then sync again to carry on.');
    return null;
  }
  return hidden === !!sync.paused ? sync : writeSync({ ...sync, paused: hidden });
}
