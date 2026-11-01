// Mapping between screenshot pixels and what is drawn on screen. Pure.

import type { Size } from './layout';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A rectangle as percentages (0–100) of a containing size, clamped to it. */
export interface PercentRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Maps `rect` (screenshot px) to percentages of `size` (the screenshot), for CSS positioning. */
export function rectToPercent(rect: Rect, size: Size): PercentRect {
  if (!(size.width > 0) || !(size.height > 0)) return { left: 0, top: 0, width: 100, height: 100 };
  const x0 = clamp(rect.x / size.width, 0, 1);
  const y0 = clamp(rect.y / size.height, 0, 1);
  const x1 = clamp((rect.x + rect.width) / size.width, 0, 1);
  const y1 = clamp((rect.y + rect.height) / size.height, 0, 1);
  return { left: x0 * 100, top: y0 * 100, width: (x1 - x0) * 100, height: (y1 - y0) * 100 };
}

/** CSS `inset()` that clips an element down to `p`. */
export function insetFor(p: PercentRect): string {
  const right = 100 - p.left - p.width;
  const bottom = 100 - p.top - p.height;
  return `inset(${fmt(p.top)}% ${fmt(right)}% ${fmt(bottom)}% ${fmt(p.left)}%)`;
}

/**
 * The largest box with `content`'s aspect ratio that fits in `box`, centred,
 * scaled up to at most `maxScale` times the content's own size.
 */
export function fitRect(content: Size, box: Size, maxScale = Infinity): Rect {
  if (!(content.width > 0) || !(content.height > 0) || !(box.width > 0) || !(box.height > 0)) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const scale = Math.min(box.width / content.width, box.height / content.height, maxScale);
  const width = content.width * scale;
  const height = content.height * scale;
  return { x: (box.width - width) / 2, y: (box.height - height) / 2, width, height };
}

/**
 * The transform (origin top left) that moves the sub-rectangle `part` (in
 * percent of an element laid out at `whole`) onto the on-screen box `onto`.
 * Used to start the zoom-out from exactly where the crop was drawn.
 */
export function transformOnto(whole: Rect, part: PercentRect, onto: Rect): { x: number; y: number; sx: number; sy: number } {
  const pw = (part.width / 100) * whole.width;
  const ph = (part.height / 100) * whole.height;
  const sx = pw > 0 ? onto.width / pw : 1;
  const sy = ph > 0 ? onto.height / ph : 1;
  const x = onto.x - whole.x - sx * (part.left / 100) * whole.width;
  const y = onto.y - whole.y - sy * (part.top / 100) * whole.height;
  return { x, y, sx, sy };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function fmt(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}
