// Which files Ponds takes as clips, shared by uploads (library page), the
// scan (offscreen document) and saving from pages (background): image and
// video types, and the display copy of an image. Plain tables and canvas
// work only: reading video files is shared/video.ts.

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

/** Video containers, by the MIME types Chrome reports for them. */
const VIDEO_TYPES: Record<string, string> = {
  'video/mp4': 'video/mp4',
  'video/x-m4v': 'video/mp4',
  'video/webm': 'video/webm',
  'video/quicktime': 'video/quicktime',
};
const VIDEO_BY_EXTENSION: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};
const VIDEO_NAMES: Record<string, string> = { 'video/mp4': 'MP4', 'video/webm': 'WebM', 'video/quicktime': 'QuickTime' };

/** Larger videos are not clips: hashing reads a file whole into memory. */
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
/** Saving a video longer than this deserves a word first: the file is large and the model sees only a few frames. */
export const LONG_VIDEO_SECONDS = 10;
/** Said before such a video is saved: a warning, not a refusal. */
export const LONG_VIDEO_WARNING = `Over ${LONG_VIDEO_SECONDS} s: a large file, and search sees only a few frames.`;
/** A recording of a tab stops and saves itself at this length. */
export const MAX_RECORDING_SECONDS = 60;

export const SUPPORTED_FORMATS = 'PNG, JPEG, GIF, WebP, AVIF, MP4, WebM and MOV';

const extensionOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

/** The image type of a file, from its MIME type or else its extension; undefined when we can't read it. */
export function imageTypeOf(file: { type: string; name: string }): string | undefined {
  if (file.type) return file.type in DECODABLE ? file.type : undefined;
  return BY_EXTENSION[extensionOf(file.name)];
}

/** The video type of a file, from its MIME type or else its extension; undefined when it isn't a video Ponds takes. */
export function videoTypeOf(file: { type: string; name: string }): string | undefined {
  return file.type ? VIDEO_TYPES[file.type] : VIDEO_BY_EXTENSION[extensionOf(file.name)];
}

/** An image or video type Ponds takes; undefined for anything else. */
export function mediaTypeOf(file: { type: string; name: string }): string | undefined {
  return imageTypeOf(file) ?? videoTypeOf(file);
}

export function isVideoType(type: string): boolean {
  return type in VIDEO_NAMES;
}

/** Whether a vault path is a video: decided by its extension, as for images (docs/vault.md). */
export function isVideoPath(path: string): boolean {
  return extensionOf(path) in VIDEO_BY_EXTENSION;
}

/** "JPEG", "PNG", "MP4"… for display. */
export function formatName(type: string): string {
  return DECODABLE[type] ?? VIDEO_NAMES[type] ?? (type.replace(/^(image|video)\//, '').toUpperCase() || 'File');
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
