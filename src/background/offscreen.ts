// The background can't message itself (runtime.sendMessage never reaches the
// sender's own context), so capture code calls these directly instead of
// going through `request()`.

import { browser } from 'wxt/browser';
import { getVaultConfig } from '@/shared/db';
import { handle, type ClipPatch, type RequestMessage, type SaveResult } from '@/shared/messages';

const OFFSCREEN_PATH = '/offscreen.html';
/** Picks up changes the folder watcher missed (or where there is none), and retries the outbox. */
const SYNC_ALARM = 'ponds-vault-sync';
const SYNC_MINUTES = 5;

let creating: Promise<void> | undefined;

/** Creates the offscreen document on demand, answers `offscreen/ensure` and keeps the vault in sync. */
export function setupOffscreen(): void {
  handle('background', { 'offscreen/ensure': () => ensureOffscreen() });

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === SYNC_ALARM) void kickIfConfigured();
  });
  void (async () => {
    if (!(await browser.alarms.get(SYNC_ALARM))) await browser.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_MINUTES });
  })().catch((error: unknown) => console.warn('[ponds] could not schedule vault sync', error));

  // Each time the worker starts: write what was queued while nothing could, and rescan.
  void kickIfConfigured();
}

/** No vault yet (onboarding): nothing to sync, so don't start the offscreen document for it. */
async function kickIfConfigured(): Promise<void> {
  try {
    if (await getVaultConfig()) await kickVault();
  } catch (error) {
    console.warn('[ponds] vault check failed', error);
  }
}

/** Makes sure the offscreen document exists. Safe to call concurrently. */
export async function ensureOffscreen(): Promise<void> {
  if (await hasOffscreen()) return;
  creating ??= browser.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      // No reason fits ML inference or folder access exactly; WORKERS is what Transformers.js
      // extensions use (ONNX Runtime may spawn workers). Chrome never closes the document for it.
      // Reasons are fixed at creation, so USER_MEDIA (recording a tab) is always among them.
      reasons: ['WORKERS', 'BLOBS', 'USER_MEDIA'],
      justification: 'Runs on-device search, records the tab area the user asked for and saves clips to the library folder the user chose.',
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

/**
 * Sends a request to the offscreen document, creating it first. Retries while
 * the document is still starting up ("Receiving end does not exist").
 */
async function sendToOffscreen<T>(message: Record<string, unknown>, what: string): Promise<{ ok: true; value: T } | { ok: false }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await ensureOffscreen();
      return { ok: true, value: (await browser.runtime.sendMessage({ ...message, to: 'offscreen' })) as T };
    } catch (error) {
      if (attempt === 2) console.warn(`[ponds] could not ${what}`, error);
      else await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
  return { ok: false };
}

/** Asks the offscreen document to write the outbox and scan the vault. Never throws. */
export async function kickVault(): Promise<void> {
  await sendToOffscreen<void>({ type: 'vault/kick' }, 'kick the vault');
}

/** Changes a clip, queued or in the vault. False when it doesn't exist or couldn't be changed. Never throws. */
export async function updateClipFromBackground(id: string, patch: ClipPatch): Promise<boolean> {
  const result = await sendToOffscreen<boolean | undefined>({ type: 'clip/update', id, patch }, 'update a clip');
  return result.ok && result.value === true;
}

/** Starts recording in the offscreen document. Never throws. */
export async function startRecordingFromBackground(message: Omit<RequestMessage<'record/start'>, 'type' | 'to'>): Promise<SaveResult> {
  const result = await sendToOffscreen<SaveResult | undefined>({ type: 'record/start', ...message }, 'start recording');
  return (result.ok && result.value) || { ok: false, error: "Couldn't start recording. Try again." };
}

/** Stops a tab's recording, saving it or not. Never throws. */
export async function stopRecordingFromBackground(tabId: number, save: boolean): Promise<SaveResult> {
  const result = await sendToOffscreen<SaveResult | undefined>({ type: 'record/stop', tabId, save }, 'stop recording');
  return (result.ok && result.value) || { ok: false, error: "Couldn't save the recording." };
}
