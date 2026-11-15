// The recording bar's text and place, and how a video's length reads. Pure.

import type { Rect } from '@/shared/types';

interface Size {
  width: number;
  height: number;
}

const GAP = 10;
const MARGIN = 8;

/** Whole seconds as `m:ss`. */
export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Where the bar goes so it stays out of the recorded area: centred below it,
 * else above it. Null when neither has room (the area fills the viewport).
 */
export function barSpot(area: Rect, bar: Size, viewport: Size): { x: number; y: number } | null {
  const below = area.y + area.height + GAP;
  const above = area.y - GAP - bar.height;
  const y = below + bar.height <= viewport.height - MARGIN ? below : above >= MARGIN ? above : null;
  if (y === null) return null;
  const x = Math.min(Math.max(area.x + area.width / 2 - bar.width / 2, MARGIN), Math.max(MARGIN, viewport.width - bar.width - MARGIN));
  return { x, y };
}
