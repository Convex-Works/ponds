// The background can't message itself (runtime.sendMessage never reaches the
// sender's own context), so capture code calls these directly instead of
// going through `request()`.

import { browser } from 'wxt/browser';
import { pendingItems } from '@/shared/db';
import { handle } from '@/shared/messages';

const OFFSCREEN_PATH = '/offscreen.html';

let creating: Promise<void> | undefined;

/** Creates the offscreen document on demand and answers `offscreen/ensure`. */
export function setupOffscreen(): void {
  handle('background', { 'offscreen/ensure': () => ensureOffscreen() });

  // Each time the worker starts: pick up items saved while nothing was embedding.
  void pendingItems()
    .then((items) => (items.length > 0 ? kickEmbedding() : undefined))
    .catch((error: unknown) => console.warn('[ponds] pending check failed', error));
}

/** Makes sure the offscreen document exists. Safe to call concurrently. */
export async function ensureOffscreen(): Promise<void> {
  if (await hasOffscreen()) return;
  creating ??= browser.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      // No reason fits ML inference exactly; WORKERS is what Transformers.js extensions use
      // (ONNX Runtime may spawn workers). The document is never closed by Chrome for this reason.
      reasons: ['WORKERS', 'BLOBS'],
      justification: 'Runs on-device search and writes clip image blobs to the user’s chosen backup folder.',
    })
    .catch(async (error: unknown) => {
      // Lost a race with another creator (e.g. after a worker restart).
      if (!(await hasOffscreen())) throw error;
    })
    .finally(() => {
      creating = undefined;
    });
  await creating;
}

async function hasOffscreen(): Promise<boolean> {
  const contexts = await browser.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [browser.runtime.getURL(OFFSCREEN_PATH)],
  });
  return contexts.length > 0;
}

/** Asks the offscreen document to embed pending items. Never throws. */
export async function kickEmbedding(): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await ensureOffscreen();
      await browser.runtime.sendMessage({ type: 'embed/kick', to: 'offscreen' });
      return;
    } catch (error) {
      // "Receiving end does not exist": the document is still starting up.
      if (attempt === 2) console.warn('[ponds] could not kick embedding', error);
      else await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
}
