import { describe, expect, it } from 'vitest';
import { aspectOf, gridMetrics, masonry, MAX_TALL } from './layout';

const opts = { columns: 3, gap: 10, columnWidth: 100, caption: 20, rowGap: 10 };

describe('aspectOf', () => {
  it('uses the crop when there is one', () => {
    expect(aspectOf({ crop: { width: 400, height: 200 }, screenshot: { width: 1000, height: 1000 } })).toBe(2);
  });
  it('falls back to the screenshot for page clips', () => {
    expect(aspectOf({ crop: null, screenshot: { width: 1600, height: 900 } })).toBeCloseTo(16 / 9);
  });
  it('treats empty sizes as square', () => {
    expect(aspectOf({ crop: { width: 0, height: 0 }, screenshot: { width: 0, height: 0 } })).toBe(1);
  });
});

describe('gridMetrics', () => {
  it('fills the width exactly', () => {
    for (const w of [360, 800, 1280, 1920, 2560]) {
      const m = gridMetrics(w);
      expect(m.columns * m.columnWidth + (m.columns - 1) * m.gap).toBeCloseTo(w);
    }
  });
  it('responds to width', () => {
    expect(gridMetrics(300).columns).toBe(1);
    expect(gridMetrics(400).columns).toBe(2);
    expect(gridMetrics(1280).columns).toBe(4);
    expect(gridMetrics(1920).columns).toBe(6);
    expect(gridMetrics(10000).columns).toBe(8);
  });
  it('never returns zero columns', () => {
    expect(gridMetrics(0).columns).toBe(1);
  });
});

describe('masonry', () => {
  it('fills the first row left to right', () => {
    const { tiles } = masonry([1, 1, 1], opts);
    expect(tiles.map((t) => t.x)).toEqual([0, 110, 220]);
    expect(tiles.map((t) => t.y)).toEqual([0, 0, 0]);
  });

  it('puts each block in the shortest column', () => {
    // Heights 200, 50, 100 → next goes under the 50-high block (column 1).
    const { tiles } = masonry([0.5, 2, 1, 1], opts);
    expect(tiles[3]).toMatchObject({ x: 110, y: 50 + 20 + 10 });
  });

  it('prefers the leftmost column on ties, so order reads left to right', () => {
    const { tiles } = masonry([1, 1, 1, 1, 1, 1], opts);
    expect(tiles.slice(3).map((t) => t.x)).toEqual([0, 110, 220]);
  });

  it('reserves the exact image height from the aspect ratio', () => {
    const { tiles } = masonry([4 / 3], opts);
    expect(tiles[0]!.height).toBe(75);
    expect(tiles[0]!.fit).toBe('contain');
  });

  it('caps very tall images and marks them as cut', () => {
    const { tiles } = masonry([0.1], opts);
    expect(tiles[0]!.height).toBe(100 * MAX_TALL);
    expect(tiles[0]!.fit).toBe('cover');
  });

  it('reports the height of the tallest column without the trailing gap', () => {
    const { height } = masonry([1, 0.5], { ...opts, columns: 2 });
    expect(height).toBe(200 + 20);
  });

  it('is empty for no items', () => {
    expect(masonry([], opts)).toEqual({ tiles: [], height: 0 });
  });

  it('handles thousands of items quickly', () => {
    const aspects = Array.from({ length: 10000 }, (_, i) => 0.5 + (i % 7) / 4);
    const start = performance.now();
    const { tiles } = masonry(aspects, { ...opts, columns: 6 });
    expect(tiles).toHaveLength(10000);
    expect(performance.now() - start).toBeLessThan(100);
  });
});
