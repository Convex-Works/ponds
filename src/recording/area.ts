// Where a recorded area sits in the tab's video frames. Pure.

import { fitWithin } from '../shared/media';
import type { Rect } from '../shared/types';

/** H.264 encoders stop near 4096 pixels on an edge. */
const MAX_CAPTURE_EDGE = 3840;

interface Size {
  width: number;
  height: number;
}

/** The frame size to ask the tab capture for at most: the viewport in device pixels, within MAX_CAPTURE_EDGE. */
export function captureSize(viewport: Size, dpr: number): Size {
  return fitWithin(Math.round(viewport.width * dpr), Math.round(viewport.height * dpr), MAX_CAPTURE_EDGE);
}

/**
 * The area, in viewport CSS pixels, in the pixels of a frame whose picture is
 * `visible` (its visibleRect). Scaled per axis, as the capture may not keep
 * the viewport's exact shape. Edges move inward to even pixels, which 4:2:0
 * frames and H.264 need, so nothing just outside the area gets in. Null when
 * less than 2 × 2 pixels are left.
 */
export function frameCrop(area: Rect, viewport: Size, visible: Rect): Rect | null {
  const sx = visible.width / viewport.width;
  const sy = visible.height / viewport.height;
  // The tolerance keeps float noise (199.99999) from costing two pixels.
  const up = (n: number) => Math.ceil(n / 2 - 1e-6) * 2;
  const down = (n: number) => Math.floor(n / 2 + 1e-6) * 2;
  const x0 = Math.max(0, up(area.x * sx));
  const y0 = Math.max(0, up(area.y * sy));
  const x1 = Math.min(down(visible.width), down((area.x + area.width) * sx));
  const y1 = Math.min(down(visible.height), down((area.y + area.height) * sy));
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  return { x: visible.x + x0, y: visible.y + y0, width: x1 - x0, height: y1 - y0 };
}
