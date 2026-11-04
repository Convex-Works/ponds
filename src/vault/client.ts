// The vault from extension pages (library, onboarding, settings): choosing
// a folder, renewing access, reading files. Pages never write the vault;
// the offscreen document does (see service.ts).

import { getVaultConfig, setVaultConfig } from '../shared/db';
import { request, type VaultStatus } from '../shared/messages';
import { readFile, isNotFound } from './fs';

/**
 * Asks for a folder and makes it the vault. Call it straight from a click
 * handler: the picker needs the user's gesture, so nothing is awaited before it.
 * Resolves with null when the user cancels the picker.
 */
export async function chooseVault(): Promise<VaultStatus | null> {
  let handle: FileSystemDirectoryHandle;
  try {
    handle = await window.showDirectoryPicker({ id: 'ponds-vault', startIn: 'documents', mode: 'readwrite' });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    throw error;
  }
  const previous = await getVaultConfig();
  const same = previous ? await previous.handle.isSameEntry(handle).catch(() => false) : false;
  await setVaultConfig({ handle, name: handle.name, connectedAt: same ? previous!.connectedAt : Date.now() });
  // The same folder again (e.g. after it was unavailable): keep the caches and the search index.
  if (same) {
    await request('vault/kick', { to: 'offscreen' });
    return request('vault/status', { to: 'offscreen' });
  }
  return request('vault/open', { to: 'offscreen' });
}

/**
 * Renews folder access after Chrome asks again (state `locked`). Call it
 * straight from a click handler. True when access was granted.
 */
export async function allowAccess(): Promise<boolean> {
  const config = await getVaultConfig();
  if (!config) return false;
  const permission = await config.handle.requestPermission({ mode: 'readwrite' });
  if (permission !== 'granted') return false;
  await request('vault/kick', { to: 'offscreen' });
  return true;
}

/** A file from the vault, or undefined when it's missing or the folder can't be read right now. */
export async function readVaultFile(path: string): Promise<File | undefined> {
  const config = await getVaultConfig();
  if (!config) return undefined;
  try {
    if ((await config.handle.queryPermission({ mode: 'read' })) !== 'granted') return undefined;
    return await readFile(config.handle, path);
  } catch (error) {
    if (!isNotFound(error) && !(error instanceof DOMException)) console.warn('[ponds] could not read', path, error);
    return undefined;
  }
}
