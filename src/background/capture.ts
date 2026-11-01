/** Shortcut, selector injection, screenshots, cropping, page extraction, saving. */

import { browser } from 'wxt/browser';
import { addItem, updateItem } from '@/shared/db';
import { uuidv7 } from '@/shared/ids';
import { emit, handle, type RequestMessage, type SaveResult } from '@/shared/messages';
import { getSettings } from '@/shared/settings';
import { displayCopy, needsDisplayCopy } from '@/shared/image';
import { SCHEMA_VERSION, type Anchor, type ElementContext, type Item, type PageExtract, type PageMeta, type Rect } from '@/shared/types';
import { kickEmbedding } from './offscreen';
import { cropBoxes } from './capture/crop';
import { canCapture, cantCaptureHere } from './capture/pages';
import { captureErrorMessage, captureViewport, encodeWebp } from './capture/screenshot';
import { fetchImage, type FetchedImage } from './capture/fetch-image';

const SELECTOR = '/content-scripts/selector.js';
const EXTRACT = '/content-scripts/extract.js';
const IMAGE_SCRIPT = '/content-scripts/image.js';
const SAVE_IMAGE_MENU = 'save-image';
const LIBRARY = '/library.html';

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
    'item/note': ({ id, note }) => setNote(id, note),
    'page/extract': async ({ tabId }) => {
      const tab = await browser.tabs.get(tabId);
      return canCapture(tab.url) ? extract(tabId) : null;
    },
    'library/open': ({ itemId }) => openLibrary(itemId),
  });
}

async function activeTab(): Promise<Browser.tabs.Tab | undefined> {
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

/** Injects the selector, which starts selection mode, or ends it if it is already on. */
async function startSelection(tab: Browser.tabs.Tab): Promise<void> {
  if (tab.id === undefined) return;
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

async function saveSelection(
  message: RequestMessage<'capture/save'>,
  sender: Browser.runtime.MessageSender,
): Promise<SaveResult> {
  const tab = sender.tab;
  if (tab?.id === undefined || tab.windowId === undefined) return { ok: false, error: 'No tab to capture.' };

  let bitmap: ImageBitmap;
  try {
    bitmap = await captureViewport(tab.windowId);
  } catch (error) {
    console.warn('[ponds] captureVisibleTab failed', error);
    return { ok: false, error: captureErrorMessage(error) };
  }

  try {
    const id = uuidv7();
    const stored = await storeCrop(id, tab, bitmap, message);
    if (!stored.ok) return stored;
    // The selector is waiting, hidden: answer now, read the page afterwards.
    void enrich(tab.id, id);
    return stored;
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

/** Stores an item cut from a viewport screenshot around `input.rect`. Doesn't close the bitmap. */
async function storeCrop(id: string, tab: Browser.tabs.Tab, bitmap: ImageBitmap, input: CropInput): Promise<SaveResult> {
  const { cropPadding } = await getSettings();
  const boxes = cropBoxes(input.rect, input.viewport, bitmap, cropPadding);
  if (!boxes) return { ok: false, error: 'The selection is off screen. Scroll it back into view.' };
  const [viewport, crop] = await Promise.all([encodeWebp(bitmap), encodeWebp(bitmap, boxes.crop)]);

  const now = Date.now();
  const item: Item = {
    id,
    schemaVersion: SCHEMA_VERSION,
    kind: input.kind,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    note: input.note.trim(),
    page: pageOf(tab),
    context: input.context,
    content: '',
    ...(input.anchor ? { anchor: input.anchor } : {}),
    screenshot: { width: bitmap.width, height: bitmap.height, dpr: boxes.scale },
    crop: boxes.crop,
    selection: boxes.selection,
    embedding: { state: 'pending' },
  };
  await addItem(item, { id, viewport, crop });
  return { ok: true, id };
}

// ── Save Image to Ponds ─────────────────────────────────────────────────

/** Saves still being written after `capture/image` answered; a note waits for them. */
const savingImages = new Map<string, Promise<boolean>>();

/** The menu click grants activeTab: hand the image's URL to the image script in the frame it was clicked in. */
async function startImageSave(tab: Browser.tabs.Tab, frameId: number, src: string): Promise<void> {
  if (tab.id === undefined) return;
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
 * fallback. Answers as soon as one of them is certain to give an item: right
 * after the screenshot when there is one, so the note panel shows at once.
 */
async function saveImage(message: RequestMessage<'capture/image'>, sender: Browser.runtime.MessageSender): Promise<SaveResult> {
  const tab = sender.tab;
  if (tab?.id === undefined || tab.windowId === undefined) return { ok: false, error: 'No tab to capture.' };
  const tabId = tab.id;
  // A screenshot only lines up with the rect in the top frame.
  const canCrop = message.rect !== null && (sender.frameId ?? 0) === 0;
  const fetching = fetchImage(message.src);
  const shot = canCrop ? await captureViewport(tab.windowId).catch(() => null) : null;

  const id = uuidv7();
  const store = async (): Promise<SaveResult> => {
    try {
      const fetched = await fetching;
      if (fetched) return await storeFetched(id, tab, fetched, message);
      if (shot) return await storeCrop(id, tab, shot, { kind: 'element', note: '', rect: message.rect!, viewport: message.viewport, context: message.context, ...(message.anchor ? { anchor: message.anchor } : {}) });
      return { ok: false, error: "Couldn't get this image. Try selecting it with the shortcut instead." };
    } catch (error) {
      console.error('[ponds] saving the image failed', error);
      return { ok: false, error: "Couldn't save. Try again." };
    } finally {
      shot?.close();
    }
  };
  const finish = (result: SaveResult) => {
    if (result.ok) void enrich(tabId, id);
    return result;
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

async function storeFetched(id: string, tab: Browser.tabs.Tab, image: FetchedImage, message: RequestMessage<'capture/image'>): Promise<SaveResult> {
  const display = needsDisplayCopy(image.type, image.blob.size, image.width, image.height)
    ? await displayCopy(image.blob, image.width, image.height).catch(() => image.blob)
    : image.blob;
  const now = Date.now();
  const item: Item = {
    id,
    schemaVersion: SCHEMA_VERSION,
    kind: 'image',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    note: '',
    page: pageOf(tab),
    image: { src: message.src.startsWith('data:') ? 'data:' : message.src, type: image.type, size: image.blob.size },
    context: message.context,
    content: '',
    ...(message.anchor ? { anchor: message.anchor } : {}),
    screenshot: { width: image.width, height: image.height, dpr: 1 },
    crop: null,
    selection: null,
    embedding: { state: 'pending' },
  };
  await addItem(item, { id, viewport: image.blob, crop: display });
  return { ok: true, id };
}

/** Sets a note, waiting for the item if it is still being saved. Re-embeds when it changed. */
async function setNote(id: string, note: string): Promise<boolean> {
  if (savingImages.has(id) && !(await savingImages.get(id))) return false;
  let changed = false;
  const updated = await updateItem(id, (item) => {
    const next = note.trim();
    changed = item.note !== next;
    item.note = next;
    if (changed) item.embedding = { ...item.embedding, state: 'pending' };
  });
  if (!updated) return false;
  if (changed) {
    emit('event/items', { ids: [id] });
    void kickEmbedding();
  }
  return true;
}

/** The popup's "Clip page": the viewport, uncropped, with the page's content. */
async function savePage(tabId: number, note: string): Promise<SaveResult> {
  const tab = await browser.tabs.get(tabId);
  if (!canCapture(tab.url) || tab.windowId === undefined) {
    void cantCaptureHere(tabId);
    return { ok: false, error: "Ponds can't capture this page." };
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
    const viewport = await encodeWebp(bitmap);
    const now = Date.now();
    const id = uuidv7(now);
    const item: Item = {
      id,
      schemaVersion: SCHEMA_VERSION,
      kind: 'page',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      note: note.trim(),
      page: mergeMeta(pageOf(tab), extracted?.meta),
      content: extracted?.content ?? '',
      // `tab.width` is the viewport in CSS pixels; good enough for the ratio.
      screenshot: { width: bitmap.width, height: bitmap.height, dpr: tab.width ? bitmap.width / tab.width : 1 },
      crop: null,
      selection: null,
      embedding: { state: 'pending' },
    };
    await addItem(item, { id, viewport, crop: viewport });
    emit('event/items', { ids: [id] });
    void kickEmbedding();
    return { ok: true, id };
  } catch (error) {
    console.error('[ponds] saving the page failed', error);
    return { ok: false, error: "Couldn't save. Try again." };
  } finally {
    bitmap.close();
  }
}

/** After a selection is saved: adds the page's metadata and content, then hands it to the model. */
async function enrich(tabId: number, id: string): Promise<void> {
  try {
    const extracted = await extract(tabId);
    if (extracted) {
      await updateItem(id, (item) => {
        item.page = mergeMeta(item.page, extracted.meta);
        item.content = extracted.content;
      });
    }
  } catch (error) {
    console.warn('[ponds] enriching item failed', error);
  }
  emit('event/items', { ids: [id] });
  void kickEmbedding();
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

function pageOf(tab: Browser.tabs.Tab): PageMeta {
  const url = tab.url ?? '';
  let domain = '';
  try {
    domain = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    // Leave it empty.
  }
  const page: PageMeta = { url, title: tab.title || url, domain };
  if (tab.favIconUrl) page.favicon = tab.favIconUrl;
  return page;
}

/**
 * Takes Defuddle's metadata over what the tab said, except the URL and domain.
 * The tab's favicon wins: it is the one the browser actually loaded.
 */
export function mergeMeta(page: PageMeta, meta: PageMeta | undefined): PageMeta {
  if (!meta) return page;
  const merged: PageMeta = { ...page };
  for (const key of ['title', 'description', 'author', 'published', 'site', 'favicon'] as const) {
    const value = meta[key]?.trim();
    if (!value) continue;
    if (key === 'favicon' && page.favicon) continue;
    merged[key] = value;
  }
  return merged;
}

// ── Library ─────────────────────────────────────────────────────────────

/** Focuses an open library tab, or opens one. With an item, opens it on that item (`#item=<id>`). */
async function openLibrary(itemId?: string): Promise<void> {
  const base = browser.runtime.getURL(LIBRARY);
  const url = itemId ? `${base}#item=${encodeURIComponent(itemId)}` : base;
  // getContexts sees our own pages without the `tabs` permission.
  const contexts = await browser.runtime
    .getContexts({ contextTypes: ['TAB'] })
    .catch(() => [] as Browser.runtime.ExtensionContext[]);
  const open = contexts.find((context) => context.tabId >= 0 && context.documentUrl?.split('#')[0] === base);
  if (open) {
    const tab = await browser.tabs.update(open.tabId, itemId ? { active: true, url } : { active: true });
    if (tab?.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
    return;
  }
  await browser.tabs.create({ url });
}
