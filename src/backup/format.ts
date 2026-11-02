import { SCHEMA_VERSION, type Item, type ItemImages } from '../shared/types';

export const MANIFEST = 'ponds-backup.json';
export const HISTORY = 'ponds-history';
export const IMAGES = 'ponds-images';
export const HISTORY_LIMIT = 5;
const HASH = /^[a-f0-9]{64}$/;
export const SNAPSHOT_NAME = /^\d{13}-[a-f0-9-]{36}\.json$/;

export interface ImageRef { hash: string; type: string; size: number }
export interface BackupEntry { item: Item; images?: { viewport: ImageRef; crop: ImageRef } }
export interface Manifest {
  format: 'ponds-backup';
  version: 1;
  savedAt: number;
  writer: string;
  entries: BackupEntry[];
}
export interface Snapshot { items: Item[]; images: ItemImages[]; revision: number }

const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const number = (v: unknown): v is number => finite(v) && v >= 0;
const string = (v: unknown): v is string => typeof v === 'string';
const timestamp = (v: unknown): v is number => number(v) && Number.isSafeInteger(v) && v <= 8.64e15;
const sourceUrl = (v: unknown): boolean => {
  if (v === '') return true;
  if (!string(v)) return false;
  try { return ['http:', 'https:', 'file:'].includes(new URL(v).protocol); } catch { return false; }
};
const optionalString = (v: unknown) => v === undefined || string(v);
const strings = (v: unknown) => Array.isArray(v) && v.every(string);
const rect = (v: unknown): boolean => object(v) && finite(v.x) && finite(v.y) && number(v.width) && number(v.height);
const nullableRect = (v: unknown) => v === null || rect(v);
const imageRef = (v: unknown): boolean => object(v) && string(v.hash) && HASH.test(v.hash) && string(v.type) && (v.type === '' || v.type.startsWith('image/')) && Number.isSafeInteger(v.size) && v.size > 0;

function validItem(v: unknown): v is Item {
  if (!object(v) || !string(v.id) || !v.id || v.schemaVersion !== SCHEMA_VERSION ||
    !['element', 'region', 'page', 'upload', 'image'].includes(v.kind) ||
    !timestamp(v.createdAt) || !timestamp(v.updatedAt) || !(v.deletedAt === null || timestamp(v.deletedAt)) ||
    !string(v.note) || !string(v.content) || !object(v.page) ||
    !['url', 'title', 'domain'].every((key) => string(v.page[key])) || !sourceUrl(v.page.url) ||
    !['favicon', 'description', 'author', 'published', 'site'].every((key) => optionalString(v.page[key])) ||
    !object(v.screenshot) || !number(v.screenshot.width) || !number(v.screenshot.height) || !number(v.screenshot.dpr) ||
    !nullableRect(v.crop) || !nullableRect(v.selection) || !object(v.embedding) ||
    !['pending', 'done', 'failed'].includes(v.embedding.state)) return false;
  if (v.file !== undefined && (!object(v.file) || !string(v.file.fileName) || !string(v.file.type) || !number(v.file.size) || !number(v.file.lastModified))) return false;
  if (v.image !== undefined && (!object(v.image) || !string(v.image.src) || !string(v.image.type) || !number(v.image.size))) return false;
  if (v.context !== undefined && (!object(v.context) || !string(v.context.kind) || !string(v.context.label) || !string(v.context.text) || !optionalString(v.context.alt) || !strings(v.context.headings))) return false;
  if (v.anchor !== undefined && (!object(v.anchor) || !string(v.anchor.selector) || !string(v.anchor.text) || !rect(v.anchor.box) || !object(v.anchor.scroll) || !finite(v.anchor.scroll.x) || !finite(v.anchor.scroll.y) || !object(v.anchor.viewport) || !number(v.anchor.viewport.width) || !number(v.anchor.viewport.height) || !number(v.anchor.dpr))) return false;
  return true;
}

export function parseManifest(value: unknown): Manifest {
  if (!object(value) || value.format !== 'ponds-backup') throw new Error('This is not a Ponds backup.');
  if (value.version !== 1) throw new Error('This backup needs a newer version of Ponds.');
  if (!timestamp(value.savedAt) || !string(value.writer) || !value.writer || !Array.isArray(value.entries)) throw new Error('The backup index is damaged.');
  const ids = new Set<string>();
  for (const entry of value.entries) {
    if (!object(entry) || !validItem(entry.item) || ids.has(entry.item.id)) throw new Error('The backup contains an invalid or duplicate clip.');
    ids.add(entry.item.id);
    if (entry.item.deletedAt === null && (!object(entry.images) || !imageRef(entry.images.viewport) || !imageRef(entry.images.crop))) throw new Error('The backup is missing image information.');
  }
  return value as unknown as Manifest;
}

export async function digest(blob: Blob): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function readManifest(folder: FileSystemDirectoryHandle, name = MANIFEST): Promise<Manifest | null> {
  let file: File;
  try { file = await (await folder.getFileHandle(name)).getFile(); }
  catch (error) { if (error instanceof DOMException && error.name === 'NotFoundError') return null; throw error; }
  // A failed first write can leave a newly created, empty file.
  if (file.size === 0) return null;
  return parseManifest(JSON.parse(await file.text()));
}

export async function readHistory(folder: FileSystemDirectoryHandle): Promise<Manifest[]> {
  let history: FileSystemDirectoryHandle;
  try { history = await folder.getDirectoryHandle(HISTORY); }
  catch (error) { if (error instanceof DOMException && error.name === 'NotFoundError') return []; throw error; }
  const versions: Manifest[] = [];
  for await (const [name, handle] of history.entries()) {
    if (handle.kind !== 'file' || !SNAPSHOT_NAME.test(name)) continue;
    try {
      const manifest = await readManifest(history, name);
      if (manifest) versions.push(manifest);
    } catch { /* An unreadable historical index doesn't prevent restoring the current one. */ }
  }
  return versions.sort((a, b) => b.savedAt - a.savedAt).slice(0, HISTORY_LIMIT - 1);
}

/** createWritable commits on close; failed writes leave the previous file intact. */
export async function writeFile(folder: FileSystemDirectoryHandle, name: string, data: Blob | string): Promise<void> {
  const stream = await (await folder.getFileHandle(name, { create: true })).createWritable();
  try { await stream.write(data); await stream.close(); }
  catch (error) { await stream.abort().catch(() => {}); throw error; }
}

/** Immutable content-addressed images; commit the index only after every image exists. */
export async function writeSnapshot(folder: FileSystemDirectoryHandle, snapshot: Snapshot, writer: string): Promise<Manifest> {
  const previous = await readManifest(folder);
  const assets = await folder.getDirectoryHandle(IMAGES, { create: true });
  const images = new Map(snapshot.images.map((image) => [image.id, image]));
  const written = new Set<string>();
  async function store(blob: Blob): Promise<ImageRef> {
    const hash = await digest(blob);
    if (!written.has(hash)) {
      let existing: File | undefined;
      try { existing = await (await assets.getFileHandle(hash)).getFile(); }
      catch (error) { if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error; }
      if (!existing || existing.size !== blob.size || await digest(existing) !== hash) await writeFile(assets, hash, blob);
      written.add(hash);
    }
    return { hash, size: blob.size, type: blob.type };
  }
  const entries: BackupEntry[] = [];
  for (const item of snapshot.items) {
    const entry: BackupEntry = { item: { ...item, embedding: { state: 'pending' } } };
    if (item.deletedAt === null) {
      const image = images.get(item.id);
      if (!image) throw new Error('A clip is missing its image. The previous backup was kept.');
      entry.images = { viewport: await store(image.viewport), crop: await store(image.crop) };
    }
    entries.push(entry);
  }
  const manifest: Manifest = { format: 'ponds-backup', version: 1, savedAt: Math.max(Date.now(), (previous?.savedAt ?? 0) + 1), writer, entries };
  // Validate before committing, including data written by older extension versions.
  parseManifest(manifest);
  const history = await folder.getDirectoryHandle(HISTORY, { create: true });
  if (previous) await writeFile(history, `${previous.savedAt}-${crypto.randomUUID()}.json`, JSON.stringify(previous));
  await writeFile(folder, MANIFEST, JSON.stringify(manifest));
  // Cleanup is best effort, after a successful commit. Never touch unrelated names.
  await prune(history, assets, manifest).catch((error) => console.warn('[ponds] backup cleanup postponed', error));
  return manifest;
}

async function prune(history: FileSystemDirectoryHandle, assets: FileSystemDirectoryHandle, current: Manifest) {
  const names: string[] = [];
  for await (const [name, handle] of history.entries()) if (handle.kind === 'file' && SNAPSHOT_NAME.test(name)) names.push(name);
  names.sort().reverse();
  const keep = names.slice(0, HISTORY_LIMIT - 1);
  const manifests = [current];
  // If any retained index is unreadable, do not garbage-collect its images.
  for (const name of keep) {
    const manifest = await readManifest(history, name);
    if (!manifest) throw new Error('A retained backup disappeared.');
    manifests.push(manifest);
  }
  for (const name of names.slice(HISTORY_LIMIT - 1)) await history.removeEntry(name);
  const referenced = new Set<string>();
  for (const manifest of manifests) for (const entry of manifest.entries) {
    if (entry.images) { referenced.add(entry.images.viewport.hash); referenced.add(entry.images.crop.hash); }
  }
  for await (const [name, handle] of assets.entries()) {
    if (handle.kind === 'file' && HASH.test(name) && !referenced.has(name)) await assets.removeEntry(name);
  }
}

/** Verify all bytes before allowing a restore to touch the database. */
export async function readSnapshot(folder: FileSystemDirectoryHandle, manifest: Manifest): Promise<ItemImages[]> {
  const live = manifest.entries.filter((entry) => entry.item.deletedAt === null);
  if (!live.length) return [];
  const assets = await folder.getDirectoryHandle(IMAGES);
  const blobs = new Map<string, Blob>();
  async function read(ref: ImageRef): Promise<Blob> {
    let blob = blobs.get(ref.hash);
    if (!blob) {
      const file = await (await assets.getFileHandle(ref.hash)).getFile();
      if (file.size !== ref.size || await digest(file) !== ref.hash) throw new Error('A backup image is damaged. Your library has not been changed.');
      blob = file;
      blobs.set(ref.hash, blob);
    }
    if (blob.size !== ref.size) throw new Error('The backup has inconsistent image information.');
    return blob.slice(0, blob.size, ref.type);
  }
  const images: ItemImages[] = [];
  for (const entry of live) images.push({ id: entry.item.id, viewport: await read(entry.images!.viewport), crop: await read(entry.images!.crop) });
  return images;
}
