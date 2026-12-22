// Every message between Ponds' parts. Each request names who answers it
// (`background` or `offscreen`); events go to every open extension page.
//
//   selector (page) ──capture/save──────────────► background ──► outbox (IndexedDB)
//   selector, media script (page) ──capture/video, capture/record*──► background
//   popup ──capture/start, capture/page, page/extract──► background
//   x-watch (x.com) ──x/bookmarked, x/page, x/tick──► background
//   background, pages ──vault/*, clip/*, model/*, embed/query──► offscreen
//   background ──record/*──► offscreen, which records the tab and queues the clip
//   background, offscreen ──event/*──► library, onboarding, options, popup
//   background ──event/x-sync──► x-watch, in the tab a sync scrolls
//
// The offscreen document (created on demand by the background) is the only
// writer of the vault folder. Everyone else reads it, or queues new clips
// in the outbox and asks the offscreen document to write them.

import { browser } from 'wxt/browser';
import type { Draft } from '../background/capture/outbox';
import type { XPost } from '../x/timeline';
import type { Anchor, ElementContext, PageExtract, PageMeta, Rect } from './types';

export type ModelState =
  | 'idle' // not loaded, nothing happening
  | 'downloading' // fetching weights (first run) — see progress
  | 'loading' // weights cached, compiling on the GPU
  | 'ready'
  | 'error'
  | 'unsupported'; // no WebGPU

export interface ModelStatus {
  state: ModelState;
  /** Bytes, summed over all model files, while downloading. */
  progress?: { loaded: number; total: number };
  error?: string;
}

export type SaveResult = { ok: true; id: string } | { ok: false; error: string };

/**
 * - `none`: no vault chosen yet (onboarding)
 * - `locked`: chosen, but folder access has to be allowed again (needs a click in a page)
 * - `unavailable`: the folder can't be read (moved, deleted, unplugged); `error` says why
 * - `ready`: readable and writable
 */
export type VaultState = 'none' | 'locked' | 'unavailable' | 'ready';

export interface VaultStatus {
  state: VaultState;
  /** The folder's name. */
  name?: string;
  error?: string;
  /** Clips saved but not yet written to the folder. */
  queued: number;
  /** `clip.json` files that couldn't be read in the last scan (left untouched). */
  damaged: number;
  /** Indexing in progress right now (later changes come as `event/indexing`). */
  indexing: IndexingProgress;
}

/**
 * Indexing work in progress, or null when there is none. `scanning`: reading
 * files in the folder that Ponds hasn't seen before (`done` of `total`
 * hashed; `total` 0 while a folder seen for the first time is listed);
 * routine scans that read nothing new don't report. `embedding`:
 * computing search vectors, `done` of `total` clips are indexed.
 */
export type IndexingProgress =
  | { phase: 'scanning'; done: number; total: number }
  | { phase: 'embedding'; done: number; total: number }
  | null;

/** A sync of the user's X bookmarks. Lasts until the browser closes. */
export interface XSync {
  state: 'idle' | 'running' | 'done' | 'stopped' | 'failed';
  /** Posts X has sent, then clips added and clips that couldn't be, so far. */
  read: number;
  saved: number;
  failed: number;
  error?: string;
  /** While running: the tab it scrolls, and that it waits for that tab to come back to the front. */
  tabId?: number;
  paused?: boolean;
}

/** What became of one bookmarked post. */
export interface XClipped {
  saved: number;
  failed: number;
  /** The first clip it added. */
  clipId?: string;
  /** The longest video it saved, in seconds. */
  longestVideo?: number;
}

/** What a `clip/update` may change. */
export interface ClipPatch {
  note?: string;
  source?: PageMeta;
  content?: string;
}

/** Requests and their responses, keyed by type. */
export interface Requests {
  // ── answered by background ──
  /** Inject the selector into a tab (popup "Select on page"). */
  'capture/start': { to: 'background'; tabId: number; response: void };
  /**
   * Sent by the selector after it has hidden itself. The tab is the sender's.
   * `rect` is the selection without padding, in viewport CSS pixels.
   */
  'capture/save': {
    to: 'background';
    kind: 'element' | 'region';
    note: string;
    rect: Rect;
    /** `innerWidth`/`innerHeight` at save time, to map CSS pixels onto the screenshot. */
    viewport: { width: number; height: number };
    context: ElementContext;
    anchor?: Anchor;
    response: SaveResult;
  };
  /**
   * "Save Image to Ponds" from the context menu, sent by the injected image
   * script. The background fetches the original; when it can't, it crops a
   * screenshot around `rect` instead. Answers as soon as the item is certain
   * to be saved, so the note panel can show at once.
   */
  'capture/image': {
    to: 'background';
    /** The image's URL, as the context menu reported it. */
    src: string;
    /** The image on screen in viewport CSS pixels, or null when it couldn't be found. */
    rect: Rect | null;
    viewport: { width: number; height: number };
    context: ElementContext;
    anchor?: Anchor;
    response: SaveResult;
  };
  /** Sets a clip's note (the note panel after "Save Image to Ponds"). Waits for a save still in progress. */
  'clip/note': { to: 'background'; id: string; note: string; response: boolean };
  /**
   * Save a page's video file as is ("Save video" in the selector, "Save Video
   * to Ponds" from the context menu). Answers once the screenshot for its
   * poster is taken; `clip/saving` then waits for the download.
   */
  'capture/video': {
    to: 'background';
    /** The video's http(s) URL. */
    src: string;
    note: string;
    context: ElementContext;
    anchor?: Anchor;
    response: SaveResult;
  };
  /** How a save that answered early (`capture/video`) ended. */
  'clip/saving': { to: 'background'; id: string; response: SaveResult };
  /**
   * Start recording an area of the sender's tab (Record in the selector).
   * Sent after the selector has hidden itself. The id is the clip's to be.
   */
  'capture/record': {
    to: 'background';
    note: string;
    /** The area in viewport CSS pixels. */
    rect: Rect;
    viewport: { width: number; height: number };
    dpr: number;
    context: ElementContext;
    anchor?: Anchor;
    response: SaveResult;
  };
  /** End the sender tab's recording, saving it or not. */
  'capture/record/stop': { to: 'background'; save: boolean; response: SaveResult };
  /** Clip the whole visible page (popup "Clip visible page"). */
  'capture/page': { to: 'background'; tabId: number; note: string; response: SaveResult };
  /** Run Defuddle on a tab and return what it found (popup metadata). `null` when the page can't be read. */
  'page/extract': { to: 'background'; tabId: number; response: PageExtract | null };
  /** Open the library, or focus it if it is already open. Optionally on one clip. */
  'library/open': { to: 'background'; clipId?: string; response: void };
  /** Make sure the offscreen document exists. Pages call this before talking to it. */
  'offscreen/ensure': { to: 'background'; response: void };
  /** A post was bookmarked on X, without `post` if X's page never showed it to Ponds. `null`: clipping these is off. */
  'x/bookmarked': { to: 'background'; post?: XPost; response: XClipped | null };
  /** X sent a page of the bookmarks list. `end`: it's the last. */
  'x/page': { to: 'background'; posts: XPost[]; end: boolean; error?: string; response: void };
  /** The sync this tab is scrolling, if any. Answers after the pages already sent are saved. */
  'x/tick': { to: 'background'; hidden: boolean; stalled: boolean; response: XSync | null };
  'x/sync/status': { to: 'background'; response: XSync };
  'x/sync/start': { to: 'background'; response: XSync };
  'x/sync/stop': { to: 'background'; response: XSync };

  // ── answered by offscreen ──
  'vault/status': { to: 'offscreen'; response: VaultStatus };
  /** Write the outbox and scan the folder. Returns at once; work happens in the background. */
  'vault/kick': { to: 'offscreen'; response: void };
  /**
   * The vault config in IndexedDB changed (a folder was chosen): drop caches
   * built from the old folder, then write the outbox and scan. Resolves once
   * the folder is set up (`.ponds/vault.json`), not when the scan is done.
   */
  'vault/open': { to: 'offscreen'; response: VaultStatus };
  /** Change a clip (in the outbox or the vault). False when it doesn't exist. Re-indexed as needed. */
  'clip/update': { to: 'offscreen'; id: string; patch: ClipPatch; response: boolean };
  /** Move a clip's image and record to the vault trash (or drop it from the outbox). */
  'clip/delete': { to: 'offscreen'; id: string; response: boolean };
  /** Start loading the model if it isn't loaded or loading. Returns the current status. */
  'model/load': { to: 'offscreen'; response: ModelStatus };
  'model/status': { to: 'offscreen'; response: ModelStatus };
  /** Embed a text search query into the meaning space. */
  'embed/query': { to: 'offscreen'; text: string; response: { vector: number[] } | { error: string } };
  /** Record `area` of a tab from a tabCapture stream id; the clip is `draft` once it stops. One recording at a time. */
  'record/start': {
    to: 'offscreen';
    streamId: string;
    tabId: number;
    area: Rect;
    viewport: { width: number; height: number };
    /** The largest frame to capture, in device pixels. */
    size: { width: number; height: number };
    draft: Draft;
    response: SaveResult;
  };
  /** Stops the tab's recording and queues it (`save`) or drops it. */
  'record/stop': { to: 'offscreen'; tabId: number; save: boolean; response: SaveResult };
}

/** Events broadcast to every open extension page. No response. */
export interface Events {
  'event/model': { status: ModelStatus };
  /** Clips were added, changed, indexed or removed (re-read them from IndexedDB). */
  'event/clips': { ids: string[] };
  'event/vault': { status: VaultStatus };
  'event/indexing': { progress: IndexingProgress };
  'event/x-sync': { sync: XSync };
  /** A recording ended on its own (the tab closed, or Chrome's "Stop sharing"). The background passes it to the tab. */
  'event/recording-ended': { tabId: number; result: SaveResult };
}

export type RequestType = keyof Requests;
type Payload<T extends RequestType> = Omit<Requests[T], 'response'>;
export type RequestMessage<T extends RequestType = RequestType> = { type: T } & Payload<T>;
export type Response<T extends RequestType> = Requests[T]['response'];
export type EventMessage<T extends keyof Events = keyof Events> = { type: T } & Events[T];

/** Sends a request to the background or the offscreen document and resolves with its response. */
export async function request<T extends RequestType>(type: T, payload: Payload<T>): Promise<Response<T>> {
  if (payload.to === 'offscreen') await browser.runtime.sendMessage({ type: 'offscreen/ensure', to: 'background' });
  return browser.runtime.sendMessage({ type, ...payload });
}

/** Broadcasts an event to every open extension page. Never throws when nobody listens. */
export function emit<T extends keyof Events>(type: T, payload: Events[T]): void {
  browser.runtime.sendMessage({ type, ...payload }).catch(() => {});
}

/** Sends an event to the scripts in one tab, which a broadcast doesn't reach. Never throws when nobody listens. */
export function emitToTab<T extends keyof Events>(tabId: number, type: T, payload: Events[T]): void {
  browser.tabs.sendMessage(tabId, { type, ...payload }).catch(() => {});
}

type Handlers<To extends 'background' | 'offscreen'> = {
  [T in RequestType as Requests[T]['to'] extends To ? T : never]?: (
    message: RequestMessage<T>,
    sender: Browser.runtime.MessageSender,
  ) => Response<T> | Promise<Response<T>>;
};

/**
 * Answers the requests addressed to `to`. Ignores everything else, so the
 * background and offscreen document can both listen without clashing.
 */
export function handle<To extends 'background' | 'offscreen'>(to: To, handlers: Handlers<To>): () => void {
  const listener = (message: any, sender: Browser.runtime.MessageSender, sendResponse: (r: unknown) => void) => {
    if (!message || message.to !== to) return false;
    const handler = (handlers as Record<string, Function | undefined>)[message.type];
    if (!handler) return false;
    Promise.resolve()
      .then(() => handler(message, sender))
      .then(sendResponse, (error: unknown) => {
        console.error(`[ponds] ${message.type} failed`, error);
        sendResponse(undefined);
      });
    return true; // keep the channel open for the async response
  };
  browser.runtime.onMessage.addListener(listener);
  return () => browser.runtime.onMessage.removeListener(listener);
}

/** Listens to broadcast events. Returns an unsubscribe function. */
export function on<T extends keyof Events>(type: T, listener: (event: Events[T]) => void): () => void {
  const wrapped = (message: any) => {
    if (message?.type === type) listener(message);
    return false;
  };
  browser.runtime.onMessage.addListener(wrapped);
  return () => browser.runtime.onMessage.removeListener(wrapped);
}
