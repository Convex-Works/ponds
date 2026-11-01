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
import { SCHEMA_VERSION, type Item } from '../shared/types';

/** Longest edge of the display copy. */
export const DISPLAY_MAX_EDGE = 2048;
/** Originals over this size get a display copy even when small in pixels. */
const DISPLAY_MAX_BYTES = 3 * 1024 * 1024;
/** Files decoded at the same time in phase 1. */
const DECODE_CONCURRENCY = 4;

/** What Chrome can decode with `createImageBitmap`. */
const DECODABLE: Record<string, string> = {
  'image/png': 'PNG',
  'image/jpeg': 'JPEG',
  'image/gif': 'GIF',
  'image/webp': 'WebP',
  'image/avif': 'AVIF',
  'image/bmp': 'BMP',
  'image/x-icon': 'ICO',
  'image/vnd.microsoft.icon': 'ICO',
};
const BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};
/** Formats the grid can show straight from the original. */
const WEB_FRIENDLY = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);

export const SUPPORTED_FORMATS = 'PNG, JPEG, GIF, WebP and AVIF';

/** The image type of a file, from its MIME type or else its extension; undefined when we can't read it. */
export function imageTypeOf(file: { type: string; name: string }): string | undefined {
  if (file.type) return file.type in DECODABLE ? file.type : undefined;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return BY_EXTENSION[ext];
}

/** "JPEG", "PNG"… for display. */
export function formatName(type: string): string {
  return DECODABLE[type] ?? (type.replace(/^image\//, '').toUpperCase() || 'Image');
}

/** How many dragged entries are images we can take (only types are known during a drag). */
export function countImages(items: Iterable<{ kind: string; type: string }>): number {
  let n = 0;
  for (const item of items) if (item.kind === 'file' && item.type in DECODABLE) n++;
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

/** Scales a size down so its longest edge is at most `max`. Never scales up. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function needsDisplayCopy(type: string, size: number, width: number, height: number): boolean {
  return Math.max(width, height) > DISPLAY_MAX_EDGE || size > DISPLAY_MAX_BYTES || !WEB_FRIENDLY.has(type);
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

async function displayCopy(file: File, width: number, height: number): Promise<Blob> {
  const size = fitWithin(width, height, DISPLAY_MAX_EDGE);
  const bitmap = await createImageBitmap(file, {
    resizeWidth: size.width,
    resizeHeight: size.height,
    resizeQuality: 'high',
  });
  try {
    const canvas = new OffscreenCanvas(size.width, size.height);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    return await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
  } finally {
    bitmap.close();
  }
}

/** Runs `task` over `list` with at most `limit` at once, starting them in order. */
async function eachLimited<T>(list: T[], limit: number, task: (value: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < list.length) await task(list[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
}
