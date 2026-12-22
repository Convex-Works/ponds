// The vault engine, in the offscreen document: the only writer of the vault
// folder. All vault work (writing the outbox and search vectors, scanning,
// edits, deletes, opening a new folder) runs through one queue, one task at a time, so no
// two of them ever see the folder half-changed.

import { onProgress, kickQueue } from '../embedding/queue';
import { clearVaultCaches, getVaultConfig, listClips, outboxIds, outboxSize } from '../shared/db';
import { emit, type ClipPatch, type IndexingProgress, type VaultStatus } from '../shared/messages';
import { isVaultFile, PONDS_DIR, serializeVault, VAULT_FILE } from './format';
import { readText, writeFile } from './fs';
import { scan, type ScanOptions } from './scan';
import { flush, removeClip, saveVectors, updateClip as writeUpdate } from './writer';

/** Folder change notifications come in bursts (a sync service, a copied folder): wait for quiet. */
const HINT_DELAY = 1500;

let tail: Promise<unknown> = Promise.resolve();
/** A sync is queued and hasn't started: more kicks join it. */
let kickQueued = false;
/** Bumped by `openVault`: work for the previous folder stops. */
let generation = 0;
let opening = 0;
/** User edits waiting in the queue: a running scan stops for them and starts again after. */
let urgent = 0;
let damaged = 0;
/** Pass 2 of a scan (hashing), when it has anything to do. */
let scanning: { done: number; total: number } | null = null;
let embedding: { done: number; total: number } | null = null;
let lastStatus = '';
let lastIndexing = 'null';
/** The generation whose `vault.json` is in place. */
let prepared = -1;
let observer: { disconnect(): void } | undefined;
let observed = -1;
let hintTimer: ReturnType<typeof setTimeout> | undefined;
let started = false;
let scanOptions: ScanOptions = {};

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = tail.then(task);
  tail = run.catch(() => {});
  return run;
}

/** Resolves once the queue is empty, including work queued meanwhile. For tests. */
export async function whenIdle(): Promise<void> {
  let seen: Promise<unknown>;
  do {
    seen = tail;
    await seen;
  } while (seen !== tail);
}

// ── status ──

function indexing(): IndexingProgress {
  if (scanning) return { phase: 'scanning', ...scanning };
  return embedding ? { phase: 'embedding', ...embedding } : null;
}

function updateIndexing(): void {
  const progress = indexing();
  const key = JSON.stringify(progress);
  if (key === lastIndexing) return;
  lastIndexing = key;
  emit('event/indexing', { progress });
}

/** The vault's state, and its folder when it can be written. */
async function readStatus(): Promise<{ status: VaultStatus; root?: FileSystemDirectoryHandle }> {
  const base = { queued: await outboxSize(), damaged, indexing: indexing() };
  const config = await getVaultConfig();
  if (!config) return { status: { state: 'none', ...base } };
  const name = config.name;
  try {
    // The offscreen document can't ask: renewing access takes a click in a page (vault/client.ts).
    if ((await config.handle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
      return { status: { state: 'locked', name, ...base } };
    }
    await config.handle.entries().next(); // throws when the folder is gone
  } catch (error) {
    return { status: { state: 'unavailable', name, error: error instanceof Error ? error.message : String(error), ...base } };
  }
  return { status: { state: 'ready', name, ...base }, root: config.handle };
}

/** Reads the status and tells pages when it changed (indexing progress has its own event). */
async function refresh(): Promise<{ status: VaultStatus; root?: FileSystemDirectoryHandle }> {
  const result = await readStatus();
  const { indexing: _, ...rest } = result.status;
  const key = JSON.stringify(rest);
  if (key !== lastStatus) {
    lastStatus = key;
    emit('event/vault', { status: result.status });
  }
  return result;
}

export async function vaultStatus(): Promise<VaultStatus> {
  return (await refresh()).status;
}

// ── work ──

/**
 * Starts the engine: follows the embedding queue's progress, writes its
 * vectors to the folder when it's done, and syncs once.
 * `options` replaces media decoding in tests.
 */
export function startVault(options: ScanOptions = {}): void {
  if (started) return;
  started = true;
  scanOptions = options;
  onProgress((progress) => {
    embedding = progress;
    updateIndexing();
    // Not a full sync: that kicks the queue, which would end here again.
    if (!progress) void enqueue(writeVectors);
  });
  kickVault();
}

/** Writes the outbox, then scans the folder. Kicks while one is waiting to start join it. */
export function kickVault(): void {
  if (kickQueued) return;
  kickQueued = true;
  void enqueue(async () => {
    kickQueued = false;
    await sync();
  });
}

async function sync(): Promise<void> {
  if (opening > 0) return; // `openVault` kicks again when it's done
  const gen = generation;
  const shouldStop = () => gen !== generation || opening > 0 || urgent > 0;
  try {
    const { root } = await refresh();
    if (!root) return;
    await prepare(root, gen);
    watch(root, gen);
    try {
      await flush(root, shouldStop);
    } catch (error) {
      // The clip stays queued; scanning still brings in what changed in the folder.
      console.warn('[ponds] could not write a queued clip', error);
    }
    await refresh();
    if (shouldStop()) return again(gen);
    const result = await scan(root, {
      ...scanOptions,
      shouldStop,
      onRecordsRead: async (count) => {
        if (damaged === count || shouldStop()) return;
        damaged = count;
        await refresh();
      },
      // Only hashing is worth showing: a routine scan that finds nothing to hash stays quiet.
      onProgress: (done, total) => {
        scanning = { done, total };
        updateIndexing();
      },
    });
    if (result.stopped) return again(gen);
    await writeVectors(); // what a locked folder or a long run of indexing left
  } catch (error) {
    console.warn('[ponds] vault sync failed', error);
  } finally {
    scanning = null;
    updateIndexing();
    kickQueue();
    await refresh().catch(() => {});
  }
}

async function writeVectors(): Promise<void> {
  const gen = generation;
  try {
    const { root } = await readStatus();
    if (root) await saveVectors(root, () => gen !== generation || opening > 0 || urgent > 0);
  } catch (error) {
    console.warn('[ponds] could not write search vectors', error);
  }
}

/** A sync that stopped for a user edit runs again after it (not for an old folder). */
function again(gen: number): void {
  if (gen === generation) kickVault();
}

/** Marks the folder as a vault. An existing `vault.json` is never overwritten, even one we don't understand. */
async function prepare(root: FileSystemDirectoryHandle, gen: number): Promise<void> {
  if (prepared === gen) return;
  const text = await readText(root, VAULT_FILE);
  if (text === undefined) await writeFile(root, VAULT_FILE, serializeVault());
  else if (!isVaultFile(text)) console.warn('[ponds] .ponds/vault.json is not one this version understands; leaving it as is');
  prepared = gen;
}

/**
 * The vault config changed (a folder was chosen): forget everything learned
 * from the old folder, set up the new one and sync. Resolves after setup,
 * before the scan.
 */
export function openVault(): Promise<VaultStatus> {
  generation++;
  opening++;
  return enqueue(async () => {
    try {
      const queued = await outboxIds();
      const dropped = (await listClips()).filter((clip) => !queued.has(clip.id)).map((clip) => clip.id);
      await clearVaultCaches();
      damaged = 0;
      if (dropped.length) emit('event/clips', { ids: dropped });
      const { status, root } = await refresh();
      if (root) {
        await prepare(root, generation).catch((error) => console.warn('[ponds] could not set up the vault', error));
        watch(root, generation);
      }
      return status;
    } finally {
      opening--;
      kickVault();
    }
  });
}

/** Changes a clip (queued or in the vault). False when it doesn't exist or can't be written now. */
export function updateClip(id: string, patch: ClipPatch): Promise<boolean> {
  urgent++;
  return enqueue(async () => {
    urgent--;
    const { root } = await readStatus();
    const ok = await writeUpdate(root, id, patch);
    if (ok) kickQueue();
    return ok;
  });
}

/** Moves a clip to the vault trash, or drops it from the outbox. */
export function deleteClip(id: string): Promise<boolean> {
  urgent++;
  return enqueue(async () => {
    urgent--;
    const { root } = await readStatus();
    const ok = await removeClip(root, id);
    await refresh();
    return ok;
  });
}

// ── watching ──

interface Observer {
  observe(handle: FileSystemHandle, options: { recursive: boolean }): Promise<void>;
  disconnect(): void;
}
type ObserverRecord = { type: string; relativePathComponents?: string[] };

/** Changes inside `.ponds/` are almost always Ponds' own writes; the periodic scan still catches hand edits. */
const ownChange = (record: ObserverRecord) => record.type !== 'errored' && record.relativePathComponents?.[0] === PONDS_DIR;

/** Watches the folder where Chrome supports it. Every report is only a hint to sync soon. */
function watch(root: FileSystemDirectoryHandle, gen: number): void {
  const FileSystemObserver = (globalThis as { FileSystemObserver?: new (callback: (records: ObserverRecord[]) => void) => Observer })
    .FileSystemObserver;
  if (!FileSystemObserver || observed === gen) return;
  observer?.disconnect();
  const next = new FileSystemObserver((records) => {
    // The observation broke (folder moved, access lost): observe again on the next sync.
    if (records.some((record) => record.type === 'errored')) observed = -1;
    if (records.every(ownChange)) return;
    clearTimeout(hintTimer);
    hintTimer = setTimeout(kickVault, HINT_DELAY);
  });
  observer = next;
  observed = gen;
  next.observe(root, { recursive: true }).catch((error: unknown) => {
    if (observer === next) observed = -1;
    console.warn('[ponds] cannot watch the vault folder', error);
  });
}
