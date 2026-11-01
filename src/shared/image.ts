// Image helpers shared by uploads (library page) and "Save Image to Ponds"
// (background): which formats we take, and the display copy.

/** Longest edge of the display copy. */
export const DISPLAY_MAX_EDGE = 2048;
/** Originals over this size get a display copy even when small in pixels. */
const DISPLAY_MAX_BYTES = 3 * 1024 * 1024;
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

/** Scales a size down so its longest edge is at most `max`. Never scales up. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function needsDisplayCopy(type: string, size: number, width: number, height: number): boolean {
  return Math.max(width, height) > DISPLAY_MAX_EDGE || size > DISPLAY_MAX_BYTES || !WEB_FRIENDLY.has(type);
}

/** A WebP copy no larger than `DISPLAY_MAX_EDGE` on its longest side. */
export async function displayCopy(file: Blob, width: number, height: number): Promise<Blob> {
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
