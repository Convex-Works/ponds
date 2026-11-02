// Every message between Ponds' parts. Each request names who answers it
// (`background` or `offscreen`); events go to every open extension page.
//
//   selector (page) ──capture/save──────────────► background ──► IndexedDB
//   popup ──capture/start, capture/page, page/extract──► background
//   pages ──model/*, embed/query──► offscreen (created on demand by background)
//   background, offscreen ──event/*──► library, onboarding, popup

import { browser } from 'wxt/browser';
import type { Anchor, ElementContext, PageExtract, Rect } from './types';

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
  /** Sets an item's note (the note panel after "Save Image to Ponds"). The item is embedded again. */
  'item/note': { to: 'background'; id: string; note: string; response: boolean };
  /** Clip the whole visible page (popup "Clip page"). */
  'capture/page': { to: 'background'; tabId: number; note: string; response: SaveResult };
  /** Run Defuddle on a tab and return what it found (popup metadata). `null` when the page can't be read. */
  'page/extract': { to: 'background'; tabId: number; response: PageExtract | null };
  /** Open the library, or focus it if it is already open. Optionally on one item. */
  'library/open': { to: 'background'; itemId?: string; response: void };
  /** Make sure the offscreen document exists. Pages call this before talking to it. */
  'offscreen/ensure': { to: 'background'; response: void };

  // ── answered by offscreen ──
  'backup/kick': { to: 'offscreen'; force?: boolean; response: boolean };
  /** Start loading the model if it isn't loaded or loading. Returns the current status. */
  'model/load': { to: 'offscreen'; response: ModelStatus };
  'model/status': { to: 'offscreen'; response: ModelStatus };
  /** Embed any items still pending. Returns at once; work happens in the background. */
  'embed/kick': { to: 'offscreen'; response: void };
  /** Embed a text search query into the meaning space. */
  'embed/query': { to: 'offscreen'; text: string; response: { vector: number[] } | { error: string } };
}

/** Events broadcast to every open extension page. No response. */
export interface Events {
  'event/model': { status: ModelStatus };
  /** Items were added, changed, embedded or deleted. */
  'event/items': { ids: string[] };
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
