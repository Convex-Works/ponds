import { describe, expect, it } from 'vitest';
import { captureSize, frameCrop } from './area';

const viewport = { width: 1000, height: 800 };

describe('frameCrop', () => {
  it('maps CSS pixels onto the frame per axis', () => {
    expect(frameCrop({ x: 100, y: 200, width: 300, height: 150 }, viewport, { x: 0, y: 0, width: 2000, height: 1600 })).toEqual({
      x: 200,
      y: 400,
      width: 600,
      height: 300,
    });
    // A capture that didn't keep the viewport's shape.
    expect(frameCrop({ x: 100, y: 100, width: 500, height: 400 }, viewport, { x: 0, y: 0, width: 1000, height: 400 })).toEqual({
      x: 100,
      y: 50,
      width: 500,
      height: 200,
    });
  });

  it('moves odd edges inward to even pixels', () => {
    expect(frameCrop({ x: 11, y: 21, width: 101, height: 51 }, viewport, { x: 0, y: 0, width: 1000, height: 800 })).toEqual({
      x: 12,
      y: 22,
      width: 100,
      height: 50,
    });
    // At a fractional scale (page zoom).
    const crop = frameCrop({ x: 33, y: 33, width: 333, height: 333 }, viewport, { x: 0, y: 0, width: 1250, height: 1000 })!;
    for (const value of Object.values(crop)) expect(value % 2).toBe(0);
    expect(crop.x).toBeGreaterThanOrEqual(33 * 1.25);
    expect(crop.x + crop.width).toBeLessThanOrEqual(366 * 1.25);
  });

  it('ignores float noise', () => {
    expect(frameCrop({ x: 99.99999999, y: 0, width: 100.00000001, height: 100 }, viewport, { x: 0, y: 0, width: 1000, height: 800 })).toEqual({
      x: 100,
      y: 0,
      width: 100,
      height: 100,
    });
  });

  it('stays inside the frame and offsets by its visible rect', () => {
    expect(frameCrop({ x: -50, y: 700, width: 2000, height: 300 }, { width: 1001, height: 801 }, { x: 0, y: 0, width: 1001, height: 801 })).toEqual({
      x: 0,
      y: 700,
      width: 1000,
      height: 100,
    });
    expect(frameCrop({ x: 0, y: 0, width: 100, height: 100 }, viewport, { x: 8, y: 4, width: 1000, height: 800 })).toEqual({
      x: 8,
      y: 4,
      width: 100,
      height: 100,
    });
  });

  it('gives null when almost nothing is left', () => {
    expect(frameCrop({ x: 1200, y: 0, width: 100, height: 100 }, viewport, { x: 0, y: 0, width: 1000, height: 800 })).toBeNull();
    expect(frameCrop({ x: 10, y: 10, width: 1, height: 100 }, viewport, { x: 0, y: 0, width: 1000, height: 800 })).toBeNull();
  });
});

describe('captureSize', () => {
  it('asks for device pixels, within the encoder limit', () => {
    expect(captureSize(viewport, 2)).toEqual({ width: 2000, height: 1600 });
    expect(captureSize({ width: 2560, height: 1440 }, 2)).toEqual({ width: 3840, height: 2160 });
  });
});
