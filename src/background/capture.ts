/** Shortcut, selector injection, screenshots, cropping, page extraction, saving to the outbox. */

import { browser } from 'wxt/browser';
import { getVaultConfig, queueClip } from '@/shared/db';
import { uuidv7 } from '@/shared/ids';
import { emit, handle, type RequestMessage, type SaveResult } from '@/shared/messages';
import { openExtensionPage } from '@/shared/open-page';
import { getSettings } from '@/shared/settings';
import { sha256 } from '@/shared/sha256';
import type { Anchor, Clip, ElementContext, PageExtract, Rect } from '@/shared/types';
import { kickVault, updateClipFromBackground } from './offscreen';
import { buildClip, mergeMeta, pageOf, type ClipInput } from './capture/clip';
import { cropBoxes } from './capture/crop';
import { canCapture, cantCaptureHere } from './capture/pages';
import { captureErrorMessage, captureViewport, encodeWebp } from './capture/screenshot';
import { fetchImage, type FetchedImage } from './capture/fetch-image';

const SELECTOR = '/content-scripts/selector.js';
const EXTRACT = '/content-scripts/extract.js';
const IMAGE_SCRIPT = '/content-scripts/image.js';
const SAVE_IMAGE_MENU = 'save-image';
const LIBRARY = '/library.html';
const ONBOARDING = '/onboarding.html';

/** What the selector's `main()` returns (see `src/entrypoints/selector.content.ts`). */
type SelectorResult = 'started' | 'stopped' | 'unsupported';

export function setupCapture(): void {
  browser.commands.onCommand.addListener((command, tab) => {
    if (command !== 'start-selection') return;
    void (tab?.id !== undefined ? Promise.resolve(tab) : activeTab()).then((t) => t && startSelection(t));
  });

  // Menus persist across worker restarts; recreate them when the extension is installed or updated.
  browser.runtime.onInstalled.addListener(() => {
    void browser.contextMenus.removeAll().then(() =>
      browser.contextMenus.create({ id: SAVE_IMAGE_MENU, title: 'Save Image to Ponds', contexts: ['image'] }),
    );
  });
  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === SAVE_IMAGE_MENU && tab && info.srcUrl) void startImageSave(tab, info.frameId ?? 0, info.srcUrl);
  });

  handle('background', {
    'capture/start': async ({ tabId }) => {
      await startSelection(await browser.tabs.get(tabId));
    },
    'capture/save': (message, sender) => saveSelection(message, sender),
    'capture/page': ({ tabId, note }) => savePage(tabId, note),
    'capture/image': (message, sender) => saveImage(message, sender),
    'clip/note': ({ id, note }) => setNote(id, note),
    'page/extract': async ({ tabId }) => {
      const tab = await browser.tabs.get(tabId);
      return canCapture(tab.url) ? extract(tabId) : null;
    },
    'library/open': ({ clipId }) => openLibrary(clipId),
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

/** Everything but the media file, which `queue` describes. */
type Draft = Omit<ClipInput, 'media'>;

/**
 * Hashes the media, puts the clip in the outbox, tells open pages and asks the
 * offscreen document to write it. A video gives its `duration` in seconds and,
 * when the caller has one, a WebP `poster` (else the offscreen document makes it).
 */
export async function queue(
  draft: Draft,
  media: { blob: Blob; width: number; height: number; duration?: number; poster?: Blob },
  viewport?: Blob,
): Promise<Clip> {
  const { blob, width, height, duration, poster } = media;
  const clip = buildClip({ ...draft, media: { type: blob.type, sha256: await sha256(blob), size: blob.size, width, height, duration } });
  await queueClip({ id: clip.id, clip, media: blob, ...(poster ? { poster } : {}), ...(viewport ? { viewport } : {}), queuedAt: Date.now() });
  emit('event/clips', { ids: [clip.id] });
  void kickVault();
  return clip;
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

/** Saves still being written after `capture/image` answered; a note waits for them. */
const savingImages = new Map<string, Promise<boolean>>();

/** The menu click grants activeTab: hand the image's URL to the image script in the frame it was clicked in. */
async function startImageSave(tab: Browser.tabs.Tab, frameId: number, src: string): Promise<void> {
  if (tab.id === undefined || !(await vaultOrOnboarding())) return;
  if (!canCapture(tab.url)) return cantCaptureHere(tab.id);
  const target = { tabId: tab.id, frameIds: [frameId] };
  try {
    await browser.scripting.executeScript({
      target,
      func: (url: string) => {
        (window as Window & { __pondsImageSrc?: string }).__pondsImageSrc = url;
      },
      args: [src],
    });
    await browser.scripting.executeScript({ target, files: [IMAGE_SCRIPT] });
  } catch (error) {
    console.warn('[ponds] image script injection failed', error);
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
  const saving = store().then(finish);
  savingImages.set(
    id,
    saving.then((r) => r.ok),
  );
  void saving.finally(() => savingImages.delete(id));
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
  if (savingImages.has(id) && !(await savingImages.get(id))) return false;
  return updateClipFromBackground(id, { note: note.trim() });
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
async function enrich(tabId: number, clip: Clip): Promise<void> {
  try {
    const extracted = await extract(tabId);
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
