/** Shortcut, selector injection, screenshots, cropping, page extraction, recording, saving to the outbox. */

import { browser } from 'wxt/browser';
import { captureSize } from '@/recording/area';
import { getClip, getVaultConfig } from '@/shared/db';
import { uuidv7 } from '@/shared/ids';
import { emitToTab, handle, on, type RequestMessage, type SaveResult } from '@/shared/messages';
import { openExtensionPage } from '@/shared/open-page';
import { getSettings } from '@/shared/settings';
import type { Anchor, Clip, ElementContext, PageExtract, Rect } from '@/shared/types';
import { probeVideo } from '@/shared/video';
import { kickVault, startRecordingFromBackground, stopRecordingFromBackground, updateClipFromBackground } from './offscreen';
import { mergeMeta, pageOf } from './capture/clip';
import { cropBoxes } from './capture/crop';
import { addToOutbox, type Draft, type QueuedMedia } from './capture/outbox';
import { canCapture, cantCaptureHere } from './capture/pages';
import { captureErrorMessage, captureViewport, encodeWebp } from './capture/screenshot';
import { fetchImage, type FetchedImage } from './capture/fetch-image';
import { fetchVideo } from './capture/fetch-video';

const SELECTOR = '/content-scripts/selector.js';
const EXTRACT = '/content-scripts/extract.js';
const MEDIA_SCRIPT = '/content-scripts/media.js';
const SAVE_IMAGE_MENU = 'save-image';
const SAVE_VIDEO_MENU = 'save-video';
const LIBRARY = '/library.html';
const ONBOARDING = '/onboarding.html';
const OPTIONS = '/options.html';

/** What the selector's `main()` returns (see `src/entrypoints/selector.content.ts`). */
type SelectorResult = 'started' | 'stopped' | 'unsupported';

export function setupCapture(): void {
  browser.commands.onCommand.addListener((command, tab) => {
    if (command !== 'start-selection') return;
    void (tab?.id !== undefined ? Promise.resolve(tab) : activeTab()).then((t) => t && startSelection(t));
  });

  // Menus persist across worker restarts; recreate them when the extension is installed or updated.
  browser.runtime.onInstalled.addListener(() => {
    void browser.contextMenus.removeAll().then(() => {
      browser.contextMenus.create({ id: SAVE_IMAGE_MENU, title: 'Save Image to Ponds', contexts: ['image'] });
      browser.contextMenus.create({ id: SAVE_VIDEO_MENU, title: 'Save Video to Ponds', contexts: ['video'] });
    });
  });
  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab || !info.srcUrl) return;
    if (info.menuItemId === SAVE_IMAGE_MENU) void startMediaSave(tab, info.frameId ?? 0, info.srcUrl, 'image');
    if (info.menuItemId === SAVE_VIDEO_MENU) void startMediaSave(tab, info.frameId ?? 0, info.srcUrl, 'video');
  });

  handle('background', {
    'capture/start': async ({ tabId }) => {
      await startSelection(await browser.tabs.get(tabId));
    },
    'capture/save': (message, sender) => saveSelection(message, sender),
    'capture/page': ({ tabId, note }) => savePage(tabId, note),
    'capture/image': (message, sender) => saveImage(message, sender),
    'capture/video': (message, sender) => saveVideo(message, sender),
    'clip/saving': async ({ id }) =>
      (await saving.get(id)) ?? ((await getClip(id)) ? { ok: true, id } : { ok: false, error: "Couldn't save. Try again." }),
    'capture/record': (message, sender) => startRecording(message, sender),
    'capture/record/stop': ({ save }, sender) => stopRecording(save, sender),
    'clip/note': ({ id, note }) => setNote(id, note),
    'page/extract': async ({ tabId }) => {
      const tab = await browser.tabs.get(tabId);
      return canCapture(tab.url) ? extract(tabId) : null;
    },
    'library/open': ({ clipId }) => openLibrary(clipId),
  });

  // Only tabs.sendMessage reaches the selector, so the offscreen document's news goes through here.
  on('event/recording-ended', (event) => {
    emitToTab(event.tabId, 'event/recording-ended', event);
    if (event.result.ok) void finishRecorded(event.tabId, event.result.id);
  });
}

async function activeTab(): Promise<Browser.tabs.Tab | undefined> {
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

/**
 * Without a vault a capture has nowhere to go, so the way in is onboarding.
 * True when there is one (merely `locked` counts: the outbox holds clips until access is renewed).
 */
export async function vaultOrOnboarding(): Promise<boolean> {
  if (await getVaultConfig().catch(() => undefined)) return true;
  await openExtensionPage(ONBOARDING);
  return false;
}

/** Injects the selector, which starts selection mode, or ends it if it is already on. */
async function startSelection(tab: Browser.tabs.Tab): Promise<void> {
  if (tab.id === undefined || !(await vaultOrOnboarding())) return;
  if (!canCapture(tab.url)) return cantCaptureHere(tab.id);
  try {
    const [result] = await browser.scripting.executeScript({ target: { tabId: tab.id }, files: [SELECTOR] });
    if ((result?.result as SelectorResult | undefined) === 'unsupported') await cantCaptureHere(tab.id);
  } catch (error) {
    console.warn('[ponds] selector injection failed', error);
    await cantCaptureHere(tab.id);
  }
}

// ── Saving ──────────────────────────────────────────────────────────────

/** A clip in the outbox, or why there isn't one (said to the user). */
type Stored = { ok: true; clip: Clip } | { ok: false; error: string };

/** Puts a clip in the outbox and asks the offscreen document to write it (see capture/outbox.ts). */
export function queue(draft: Draft, media: QueuedMedia, viewport?: Blob): Promise<Clip> {
  return addToOutbox(draft, media, kickVault, viewport);
}

/** Saves still running after their request answered (`capture/image`, `capture/video`); notes and `clip/saving` wait for them. */
const saving = new Map<string, Promise<SaveResult>>();

function keepSaving(id: string, save: Promise<SaveResult>): void {
  saving.set(id, save);
  void save.finally(() => saving.delete(id));
}

async function saveSelection(
  message: RequestMessage<'capture/save'>,
  sender: Browser.runtime.MessageSender,
): Promise<SaveResult> {
  const tab = sender.tab;
  if (tab?.id === undefined || tab.windowId === undefined) return { ok: false, error: 'No page to clip.' };

  let bitmap: ImageBitmap;
  try {
    bitmap = await captureViewport(tab.windowId);
  } catch (error) {
    console.warn('[ponds] captureVisibleTab failed', error);
    return { ok: false, error: captureErrorMessage(error) };
  }

  try {
    const stored = await storeCrop(uuidv7(), tab, bitmap, message);
    if (!stored.ok) return stored;
    // The selector is waiting, hidden: answer now, read the page afterwards.
    void enrich(tab.id, stored.clip);
    return { ok: true, id: stored.clip.id };
  } catch (error) {
    console.error('[ponds] saving failed', error);
    return { ok: false, error: "Couldn't save. Try again." };
  } finally {
    bitmap.close();
  }
}

interface CropInput {
  kind: 'element' | 'region';
  note: string;
  rect: Rect;
  viewport: { width: number; height: number };
  context: ElementContext;
  anchor?: Anchor;
}

/**
 * Queues a clip whose image is the crop around `input.rect`, with the whole
 * screenshot kept as its viewport. Doesn't close the bitmap.
 */
async function storeCrop(id: string, tab: Browser.tabs.Tab, bitmap: ImageBitmap, input: CropInput): Promise<Stored> {
  const { cropPadding } = await getSettings();
  const boxes = cropBoxes(input.rect, input.viewport, bitmap, cropPadding);
  if (!boxes) return { ok: false, error: 'The selection is off screen. Scroll it back into view.' };
  const [viewport, crop] = await Promise.all([encodeWebp(bitmap), encodeWebp(bitmap, boxes.crop)]);
  const clip = await queue(
    {
      id,
      kind: input.kind,
      createdAt: Date.now(),
      note: input.note,
      tabTitle: tab.title,
      source: pageOf(tab),
      context: input.context,
      anchor: input.anchor,
      capture: {
        viewport: { width: bitmap.width, height: bitmap.height, dpr: boxes.scale },
        crop: boxes.crop,
        selection: boxes.selection,
      },
    },
    { blob: crop, width: boxes.crop.width, height: boxes.crop.height },
    viewport,
  );
  return { ok: true, clip };
}

// ── Save Image to Ponds ─────────────────────────────────────────────────

/** The menu click grants activeTab: hand the URL to the media script in the frame it was clicked in. */
async function startMediaSave(tab: Browser.tabs.Tab, frameId: number, src: string, kind: 'image' | 'video'): Promise<void> {
  if (tab.id === undefined || !(await vaultOrOnboarding())) return;
  if (!canCapture(tab.url)) return cantCaptureHere(tab.id);
  const target = { tabId: tab.id, frameIds: [frameId] };
  try {
    await browser.scripting.executeScript({
      target,
      func: (media: { src: string; kind: 'image' | 'video' }) => {
        (window as Window & { __pondsMedia?: typeof media }).__pondsMedia = media;
      },
      args: [{ src, kind }],
    });
    await browser.scripting.executeScript({ target, files: [MEDIA_SCRIPT] });
  } catch (error) {
    console.warn('[ponds] media script injection failed', error);
    await cantCaptureHere(tab.id);
  }
}

/**
 * Fetches the original image and, at the same time, screenshots the tab as a
 * fallback. Answers as soon as one of them is certain to give a clip: right
 * after the screenshot when there is one, so the note panel shows at once.
 */
async function saveImage(message: RequestMessage<'capture/image'>, sender: Browser.runtime.MessageSender): Promise<SaveResult> {
  const tab = sender.tab;
  if (tab?.id === undefined || tab.windowId === undefined) return { ok: false, error: 'No page to clip.' };
  const tabId = tab.id;
  // A screenshot only lines up with the rect in the top frame.
  const canCrop = message.rect !== null && (sender.frameId ?? 0) === 0;
  const fetching = fetchImage(message.src);
  const shot = canCrop ? await captureViewport(tab.windowId).catch(() => null) : null;

  const id = uuidv7();
  const store = async (): Promise<Stored> => {
    try {
      const fetched = await fetching;
      if (fetched) return { ok: true, clip: await storeFetched(id, tab, fetched, message) };
      if (shot) return await storeCrop(id, tab, shot, { kind: 'element', note: '', rect: message.rect!, viewport: message.viewport, context: message.context, anchor: message.anchor });
      return { ok: false, error: "Couldn't get this image. Try selecting it with the shortcut instead." };
    } catch (error) {
      console.error('[ponds] saving the image failed', error);
      return { ok: false, error: "Couldn't save. Try again." };
    } finally {
      shot?.close();
    }
  };
  const finish = (stored: Stored): SaveResult => {
    if (!stored.ok) return stored;
    void enrich(tabId, stored.clip);
    return { ok: true, id };
  };

  if (!shot) return finish(await store());
  keepSaving(id, store().then(finish));
  return { ok: true, id };
}

/** Queues the original image's bytes untouched; the offscreen document makes any display copy. */
function storeFetched(id: string, tab: Browser.tabs.Tab, image: FetchedImage, message: RequestMessage<'capture/image'>): Promise<Clip> {
  return queue(
    {
      id,
      kind: 'image',
      createdAt: Date.now(),
      note: '',
      tabTitle: tab.title,
      source: pageOf(tab),
      mediaUrl: message.src.startsWith('data:') ? 'data:' : message.src,
      context: message.context,
      anchor: message.anchor,
    },
    image,
  );
}

/** Sets a note, waiting for the clip if it is still being saved. */
async function setNote(id: string, note: string): Promise<boolean> {
  const pending = saving.get(id);
  if (pending && !(await pending).ok) return false;
  return updateClipFromBackground(id, { note: note.trim() });
}

// ── Videos ──────────────────────────────────────────────────────────────

/**
 * Downloads a video's file and queues it untouched. Answers at once, so the
 * asking script can show itself again; `clip/saving` waits for the download.
 * The poster is made from the file when it is written (a screenshot of the
 * player would keep its controls and bars).
 */
async function saveVideo(message: RequestMessage<'capture/video'>, sender: Browser.runtime.MessageSender): Promise<SaveResult> {
  const tab = sender.tab;
  if (tab?.id === undefined) return { ok: false, error: 'No page to clip.' };
  const tabId = tab.id;
  // The page as it is now, not after a long download.
  const extracting = extract(tabId);
  const id = uuidv7();
  const store = async (): Promise<SaveResult> => {
    try {
      const fetched = await fetchVideo(message.src);
      if ('error' in fetched) return { ok: false, error: fetched.error };
      const video = await probeVideo(fetched.blob).catch((error: unknown) => {
        console.warn('[ponds] video unreadable', message.src, error);
        return null;
      });
      if (!video) return { ok: false, error: "Ponds can't play this video's file." };
      const clip = await queue(
        {
          id,
          kind: 'video',
          createdAt: Date.now(),
          note: message.note,
          tabTitle: tab.title,
          source: pageOf(tab),
          mediaUrl: message.src,
          context: message.context,
          anchor: message.anchor,
        },
        { blob: fetched.blob, ...video },
      );
      void enrich(tabId, clip, extracting);
      return { ok: true, id };
    } catch (error) {
      console.warn('[ponds] saving the video failed', message.src, error);
      return { ok: false, error: "Couldn't save. Try again." };
    }
  };
  keepSaving(id, store());
  return { ok: true, id };
}

// ── Recording ───────────────────────────────────────────────────────────

/** Starts recording an area of the sender's tab in the offscreen document. Needs the optional `tabCapture` permission. */
async function startRecording(message: RequestMessage<'capture/record'>, sender: Browser.runtime.MessageSender): Promise<SaveResult> {
  const tab = sender.tab;
  if (tab?.id === undefined) return { ok: false, error: 'No page to record.' };
  if (!(await browser.permissions.contains({ permissions: ['tabCapture'] }))) {
    void openExtensionPage(OPTIONS);
    return { ok: false, error: 'Turn on recording in Ponds settings, then try again.' };
  }
  let streamId: string;
  try {
    // Allowed because the shortcut invoked Ponds on this tab (activeTab).
    streamId = await browser.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  } catch (error) {
    console.warn('[ponds] tab capture refused', error);
    return { ok: false, error: "Ponds can't record this tab. Press the shortcut again to retry." };
  }
  const now = Date.now();
  recordedPages.set(tab.id, extract(tab.id));
  return startRecordingFromBackground({
    streamId,
    tabId: tab.id,
    area: message.rect,
    viewport: message.viewport,
    size: captureSize(message.viewport, message.dpr),
    draft: {
      id: uuidv7(now),
      kind: 'recording',
      createdAt: now,
      note: message.note,
      tabTitle: tab.title,
      source: pageOf(tab),
      context: message.context,
      anchor: message.anchor,
    },
  });
}

async function stopRecording(save: boolean, sender: Browser.runtime.MessageSender): Promise<SaveResult> {
  const tabId = sender.tab?.id;
  if (tabId === undefined) return { ok: false, error: 'No page to record.' };
  const result = await stopRecordingFromBackground(tabId, save);
  if (result.ok) await finishRecorded(tabId, result.id);
  else recordedPages.delete(tabId);
  return result;
}

/** The page as it was when each tab's recording started. Lost if the worker restarts meanwhile; then it is read at the end. */
const recordedPages = new Map<number, Promise<PageExtract | null>>();

async function finishRecorded(tabId: number, id: string): Promise<void> {
  const extracting = recordedPages.get(tabId);
  recordedPages.delete(tabId);
  const clip = await getClip(id);
  if (clip) void enrich(tabId, clip, extracting);
}

/** The popup's "Clip visible page": the viewport, uncropped, with the page's content. */
async function savePage(tabId: number, note: string): Promise<SaveResult> {
  if (!(await vaultOrOnboarding())) return { ok: false, error: 'Choose a folder for your library first.' };
  const tab = await browser.tabs.get(tabId);
  if (!canCapture(tab.url) || tab.windowId === undefined) {
    void cantCaptureHere(tabId);
    return { ok: false, error: "Ponds can't clip this page." };
  }
  // captureVisibleTab shoots whatever tab is showing in the window, so never
  // save another tab's pixels under this page's name.
  if (!tab.active) return { ok: false, error: 'Switch to the page you want to clip and try again.' };

  let bitmap: ImageBitmap;
  let extracted: PageExtract | null;
  try {
    [bitmap, extracted] = await Promise.all([captureViewport(tab.windowId), extract(tabId)]);
  } catch (error) {
    console.warn('[ponds] captureVisibleTab failed', error);
    return { ok: false, error: captureErrorMessage(error) };
  }

  try {
    const now = Date.now();
    const clip = await queue(
      {
        id: uuidv7(now),
        kind: 'page',
        createdAt: now,
        note,
        tabTitle: tab.title,
        source: mergeMeta(pageOf(tab), extracted?.meta),
        content: extracted?.content ?? '',
      },
      { blob: await encodeWebp(bitmap), width: bitmap.width, height: bitmap.height },
    );
    return { ok: true, id: clip.id };
  } catch (error) {
    console.error('[ponds] saving the page failed', error);
    return { ok: false, error: "Couldn't save. Try again." };
  } finally {
    bitmap.close();
  }
}

/**
 * After a clip is queued: adds the page's metadata and content. The file
 * keeps the name it got from the tab title.
 */
async function enrich(tabId: number, clip: Clip, extracting = extract(tabId)): Promise<void> {
  try {
    const extracted = await extracting;
    if (!extracted || !clip.source) return;
    await updateClipFromBackground(clip.id, { source: mergeMeta(clip.source, extracted.meta), content: extracted.content });
  } catch (error) {
    console.warn('[ponds] enriching clip failed', error);
  }
}

/** Runs Defuddle in the tab. `null` when the page can't be read. */
async function extract(tabId: number): Promise<PageExtract | null> {
  try {
    const [result] = await browser.scripting.executeScript({ target: { tabId }, files: [EXTRACT] });
    return (result?.result as PageExtract | null | undefined) ?? null;
  } catch (error) {
    console.warn('[ponds] extraction failed', error);
    return null;
  }
}

// ── Library ─────────────────────────────────────────────────────────────

/** Focuses an open library tab, or opens one. With a clip, opens it on that clip. */
function openLibrary(clipId?: string): Promise<void> {
  return openExtensionPage(LIBRARY, clipId ? `#item=${encodeURIComponent(clipId)}` : undefined);
}
