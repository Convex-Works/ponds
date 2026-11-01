// Masonry maths for the library grid. Pure, so it can be tested and run for
// thousands of items without touching the DOM.

/** Width and height of something in any unit; only the ratio matters here. */
export interface Size {
  width: number;
  height: number;
}

/** What the grid needs to know about an item to place it. */
export interface Sizable {
  crop: Size | null;
  screenshot: Size;
}

/** Where a block sits in the grid, in CSS pixels relative to the grid. */
export interface Tile {
  x: number;
  y: number;
  width: number;
  /** Height of the image box (the caption sits below it). */
  height: number;
  /** `cover` when the image is taller than the grid allows and is cut at the bottom. */
  fit: 'contain' | 'cover';
}

export interface GridMetrics {
  columns: number;
  gap: number;
  columnWidth: number;
}

/** Tallest image box allowed, as height / width. Taller crops are cut at the bottom. */
export const MAX_TALL = 2.5;
/** Shortest image box allowed, as height / width. Wider crops are letterboxed. */
export const MIN_TALL = 0.2;

/** Width / height of an item's image: the crop, or the whole screenshot for page clips. */
export function aspectOf(item: Sizable): number {
  const size = item.crop ?? item.screenshot;
  if (!(size.width > 0) || !(size.height > 0)) return 1;
  return size.width / size.height;
}

/**
 * Column count and gap for a grid `width` CSS pixels wide. Aims for columns
 * about `target` wide, never fewer than two on anything wider than a phone.
 */
export function gridMetrics(width: number, target = 260, maxColumns = 8): GridMetrics {
  const w = Math.max(0, width);
  const gap = w < 640 ? 16 : 28;
  let columns = Math.floor((w + gap) / (target + gap));
  columns = Math.min(maxColumns, Math.max(w >= 340 ? 2 : 1, columns));
  const columnWidth = Math.max(0, (w - gap * (columns - 1)) / columns);
  return { columns, gap, columnWidth };
}

export interface MasonryOptions extends GridMetrics {
  /** Height of the caption under each image, gap to the image included. */
  caption: number;
  /** Space between a block's caption and the next block below. */
  rowGap: number;
}

/**
 * Places blocks in reading order: each goes into the currently shortest
 * column (leftmost on ties), so the sequence reads left to right, top to
 * bottom. Returns one tile per aspect ratio and the total height.
 */
export function masonry(aspects: readonly number[], o: MasonryOptions): { tiles: Tile[]; height: number } {
  const heights = new Array<number>(o.columns).fill(0);
  const tiles: Tile[] = [];
  for (const aspect of aspects) {
    let col = 0;
    for (let c = 1; c < o.columns; c++) if (heights[c]! < heights[col]! - 0.5) col = c;
    const ratio = 1 / (aspect > 0 ? aspect : 1);
    const clamped = Math.min(MAX_TALL, Math.max(MIN_TALL, ratio));
    const height = Math.round(o.columnWidth * clamped);
    const y = heights[col]!;
    tiles.push({
      x: Math.round(col * (o.columnWidth + o.gap)),
      y,
      width: Math.round(o.columnWidth),
      height,
      fit: ratio > MAX_TALL ? 'cover' : 'contain',
    });
    heights[col] = y + height + o.caption + o.rowGap;
  }
  const tallest = Math.max(0, ...heights);
  return { tiles, height: tallest > 0 ? tallest - o.rowGap : 0 };
}
