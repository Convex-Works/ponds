// Viewport screenshots and WebP encoding, in the service worker.

import { browser } from 'wxt/browser';
import type { Rect } from '@/shared/types';

const QUALITY = 0.9;

/**
 * `captureVisibleTab` as a PNG data URL. Chromium allows about two calls a
 * second per extension, so a quota error is retried a few times.
 */
export async function captureViewport(windowId: number): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await browser.tabs.captureVisibleTab(windowId, { format: 'png' });
    } catch (error) {
      lastError = error;
      if (!/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND|quota/i.test(String((error as Error)?.message ?? error))) break;
      await new Promise((resolve) => setTimeout(resolve, 350 + attempt * 150));
    }
  }
  throw lastError;
}

export async function decodeViewport(dataUrl: string): Promise<ImageBitmap> {
  return createImageBitmap(await (await fetch(dataUrl)).blob());
}

/** Encodes the whole bitmap, or a region of it in image pixels, as WebP. */
export async function encodeWebp(bitmap: ImageBitmap, region?: Rect): Promise<Blob> {
  const r = region ?? { x: 0, y: 0, width: bitmap.width, height: bitmap.height };
  const canvas = new OffscreenCanvas(r.width, r.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No 2D canvas in the background worker');
  context.drawImage(bitmap, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height);
  return canvas.convertToBlob({ type: 'image/webp', quality: QUALITY });
}

/** Turns a failed capture into something to show the user. */
export function captureErrorMessage(error: unknown): string {
  const message = String((error as Error)?.message ?? error);
  if (/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND|quota/i.test(message)) return 'Too many clips at once. Try again in a moment.';
  if (/permission|activeTab|<all_urls>|Cannot access/i.test(message)) {
    return 'Ponds lost access to this tab. Press the shortcut again to retry.';
  }
  return "Couldn't take the screenshot. Try again.";
}
