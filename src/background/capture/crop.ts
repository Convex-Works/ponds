import type { Rect } from '@/shared/types';

export interface Size {
  width: number;
  height: number;
}

export interface CropBoxes {
  /** Image pixels per viewport CSS pixel (device pixel ratio × page zoom). */
  scale: number;
  /** The selection without padding, in image pixels, clamped to the image. */
  selection: Rect;
  /** The selection with padding, in image pixels, clamped to the image. */
  crop: Rect;
}

/**
 * Maps a selection in viewport CSS pixels onto the viewport screenshot.
 * `padding` is in CSS pixels. Edges are rounded outwards to whole pixels.
 * Returns `null` when the selection lies entirely outside the screenshot.
 */
export function cropBoxes(rect: Rect, viewport: Size, image: Size, padding: number): CropBoxes | null {
  const scale = viewport.width > 0 ? image.width / viewport.width : 1;
  const pad = Math.max(0, padding) * scale;
  const left = rect.x * scale;
  const top = rect.y * scale;
  const right = (rect.x + rect.width) * scale;
  const bottom = (rect.y + rect.height) * scale;
  const selection = clampEdges(left, top, right, bottom, image);
  if (!selection) return null;
  const crop = clampEdges(left - pad, top - pad, right + pad, bottom + pad, image)!;
  return { scale, selection, crop };
}

function clampEdges(left: number, top: number, right: number, bottom: number, image: Size): Rect | null {
  // Small tolerance so float noise (e.g. 199.99999) doesn't add a pixel.
  const x0 = Math.max(0, Math.floor(left + 1e-6));
  const y0 = Math.max(0, Math.floor(top + 1e-6));
  const x1 = Math.min(image.width, Math.ceil(right - 1e-6));
  const y1 = Math.min(image.height, Math.ceil(bottom - 1e-6));
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
