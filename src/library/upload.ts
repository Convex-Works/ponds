// Image files dropped onto the library become `upload` items.
//
// Two phases, so dropped images show up at once:
//   1. Decode each file just far enough to know its size, store the file
//      as-is (as both original and display image) and show it.
//   2. Then, one at a time, replace the display image with a smaller WebP
//      copy where the original is big or an awkward format. The grid, the
//      detail view and the model read the display copy; the original is
//      kept untouched for "Open original".

import { addItem, getItem, putImages } from '../shared/db';
import { uuidv7 } from '../shared/ids';
import { displayCopy, imageTypeOf, needsDisplayCopy } from '../shared/image';
import { SCHEMA_VERSION, type Item } from '../shared/types';

export { formatName, SUPPORTED_FORMATS } from '../shared/image';

/** Files decoded at the same time in phase 1. */
const DECODE_CONCURRENCY = 4;

/** How many dragged entries are images we can take (only types are known during a drag). */
export function countImages(items: Iterable<{ kind: string; type: string }>): number {
  let n = 0;
  for (const item of items) if (item.kind === 'file' && imageTypeOf({ type: item.type, name: '' })) n++;
  return n;
}

/**
 * A title from a file name: no extension, separators as spaces. Names a
 * camera or tool made up (IMG_2034, DSC00012, PXL_20261101_…, hashes,
 * bare numbers) say nothing, so they give no title and the model sees
 * only the image.
 */
export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[a-z0-9]{1,5}$/i, '').trim();
  const generated =
    /^(img|dsc|dscn|dscf|pxl|mvimg|photo|image|screenshot|screen shot|scan|untitled|capture|frame)?[\s_-]*[\d_\s.-]{3,}$/i.test(base) ||
    /^[0-9a-f]{12,}$/i.test(base.replace(/[-_]/g, '')) ||
    /^(img|dsc|pxl|signal|whatsapp image)[\s_-]/i.test(base) ||
    /^(screenshot|screen shot|cleanshot)\b.*\d{2}[.:]\d{2}/i.test(base) ||
    /^(image|img|photo|picture|pic|untitled|download|file|screenshot)(\s*\(\d+\))?$/i.test(base);
  if (generated) return '';
  return base.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export interface Rejected {
  name: string;
  reason: string;
}

export interface UploadHooks {
  /** An item was stored and can be shown. Called as each is ready; `createdAt` keeps drop order. */
  added(item: Item): void;
}

export interface UploadResult {
  ids: string[];
  rejected: Rejected[];
}

interface Accepted {
  file: File;
  type: string;
  createdAt: number;
}

/**
 * Stores dropped files as `upload` items (phase 1, calling `hooks.added` per
 * item), then makes display copies (phase 2). Resolves when both are done.
 */
export async function importFiles(files: File[], hooks: UploadHooks): Promise<UploadResult> {
  const rejected: Rejected[] = [];
  const accepted: Accepted[] = [];
  const now = Date.now();
  // Newest first in the grid, so the first file dropped gets the latest time and leads.
  files.forEach((file) => {
    const type = imageTypeOf(file);
    if (type) accepted.push({ file, type, createdAt: 0 });
    else rejected.push({ name: file.name, reason: 'not a supported image' });
  });
  accepted.forEach((a, i) => (a.createdAt = now + (accepted.length - 1 - i)));

  const stored: { item: Item; file: File }[] = [];
  await eachLimited(accepted, DECODE_CONCURRENCY, async ({ file, type, createdAt }) => {
    try {
      const item = await storeOriginal(file, type, createdAt);
      stored.push({ item, file });
      hooks.added(item);
    } catch (error) {
      console.warn('[ponds] could not add', file.name, error);
      rejected.push({ name: file.name, reason: 'couldn’t be read' });
    }
  });

  for (const { item, file } of stored) {
    const { width, height } = item.screenshot;
    if (!needsDisplayCopy(item.file!.type, file.size, width, height)) continue;
    try {
      const copy = await displayCopy(file, width, height);
      if (await getItem(item.id)) await putImages({ id: item.id, viewport: file, crop: copy });
    } catch (error) {
      // The original still works as the display image.
      console.warn('[ponds] no display copy for', file.name, error);
    }
  }

  return { ids: stored.map((s) => s.item.id), rejected };
}

async function storeOriginal(file: File, type: string, createdAt: number): Promise<Item> {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  bitmap.close();
  const item: Item = {
    id: uuidv7(createdAt),
    schemaVersion: SCHEMA_VERSION,
    kind: 'upload',
    createdAt,
    updatedAt: createdAt,
    deletedAt: null,
    note: '',
    page: { url: '', title: titleFromFileName(file.name), domain: '' },
    file: { fileName: file.name, type, size: file.size, lastModified: file.lastModified },
    content: '',
    screenshot: { width, height, dpr: 1 },
    crop: null,
    selection: null,
    embedding: { state: 'pending' },
  };
  await addItem(item, { id: item.id, viewport: file, crop: file });
  return item;
}

/** Runs `task` over `list` with at most `limit` at once, starting them in order. */
async function eachLimited<T>(list: T[], limit: number, task: (value: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < list.length) await task(list[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
}
