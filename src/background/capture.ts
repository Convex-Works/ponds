/** Shortcut, selector injection, screenshots, cropping, page extraction, saving. */

import { browser } from 'wxt/browser';
import { addItem, updateItem } from '@/shared/db';
import { uuidv7 } from '@/shared/ids';
import { emit, handle, type RequestMessage, type SaveResult } from '@/shared/messages';
import { getSettings } from '@/shared/settings';
import { SCHEMA_VERSION, type Item, type PageExtract, type PageMeta } from '@/shared/types';
import { kickEmbedding } from './offscreen';
import { cropBoxes } from './capture/crop';
import { canCapture, cantCaptureHere } from './capture/pages';
import { captureErrorMessage, captureViewport, encodeWebp } from './capture/screenshot';

const SELECTOR = '/content-scripts/selector.js';
const EXTRACT = '/content-scripts/extract.js';
const LIBRARY = '/library.html';

/** What the selector's `main()` returns (see `src/entrypoints/selector.content.ts`). */
type SelectorResult = 'started' | 'stopped' | 'unsupported';

export function setupCapture(): void {
  browser.commands.onCommand.addListener((command, tab) => {
    if (command !== 'start-selection') return;
    void (tab?.id !== undefined ? Promise.resolve(tab) : activeTab()).then((t) => t && startSelection(t));
  });

  handle('background', {
    'capture/start': async ({ tabId }) => {
      await startSelection(await browser.tabs.get(tabId));
    },
    'capture/save': (message, sender) => saveSelection(message, sender),
    'capture/page': ({ tabId, note }) => savePage(tabId, note),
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
    const { cropPadding } = await getSettings();
    const boxes = cropBoxes(message.rect, message.viewport, bitmap, cropPadding);
    if (!boxes) return { ok: false, error: 'The selection is off screen. Scroll it back into view.' };
    const [viewport, crop] = await Promise.all([encodeWebp(bitmap), encodeWebp(bitmap, boxes.crop)]);

    const now = Date.now();
    const id = uuidv7(now);
    const item: Item = {
      id,
      schemaVersion: SCHEMA_VERSION,
      kind: message.kind,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      note: message.note.trim(),
      page: pageOf(tab),
      context: message.context,
      content: '',
      anchor: message.anchor,
      screenshot: { width: bitmap.width, height: bitmap.height, dpr: boxes.scale },
      crop: boxes.crop,
      selection: boxes.selection,
      embedding: { state: 'pending' },
    };
    await addItem(item, { id, viewport, crop });
    // The selector is waiting, hidden: answer now, read the page afterwards.
    void enrich(tab.id, id);
    return { ok: true, id };
  } catch (error) {
    console.error('[ponds] saving failed', error);
    return { ok: false, error: "Couldn't save. Try again." };
  } finally {
    bitmap.close();
  }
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
