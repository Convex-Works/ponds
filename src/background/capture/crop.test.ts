import { describe, expect, it } from 'vitest';
import { cropBoxes } from './crop';

const viewport = { width: 1000, height: 800 };

describe('cropBoxes', () => {
  it('maps CSS pixels to image pixels at DPR 1 and pads', () => {
    const boxes = cropBoxes({ x: 100, y: 200, width: 300, height: 150 }, viewport, { width: 1000, height: 800 }, 24);
    expect(boxes).toEqual({
      scale: 1,
      selection: { x: 100, y: 200, width: 300, height: 150 },
      crop: { x: 76, y: 176, width: 348, height: 198 },
    });
  });

  it('scales the selection and the padding at DPR 2', () => {
    const boxes = cropBoxes({ x: 100, y: 200, width: 300, height: 150 }, viewport, { width: 2000, height: 1600 }, 24);
    expect(boxes).toEqual({
      scale: 2,
      selection: { x: 200, y: 400, width: 600, height: 300 },
      crop: { x: 152, y: 352, width: 696, height: 396 },
    });
  });

  it('clamps the padding at the image edges', () => {
    const boxes = cropBoxes({ x: 10, y: 5, width: 980, height: 790 }, viewport, { width: 2000, height: 1600 }, 24)!;
    expect(boxes.selection).toEqual({ x: 20, y: 10, width: 1960, height: 1580 });
    expect(boxes.crop).toEqual({ x: 0, y: 0, width: 2000, height: 1600 });
  });

  it('clamps a selection that sticks out of the viewport', () => {
    const boxes = cropBoxes({ x: -50, y: 700, width: 200, height: 300 }, viewport, { width: 1000, height: 800 }, 0)!;
    expect(boxes.selection).toEqual({ x: 0, y: 700, width: 150, height: 100 });
    expect(boxes.crop).toEqual(boxes.selection);
  });

  it('rounds fractional edges outwards', () => {
    const boxes = cropBoxes({ x: 10.25, y: 10.75, width: 20.5, height: 5 }, viewport, { width: 1500, height: 1200 }, 0)!;
    expect(boxes.scale).toBe(1.5);
    // 15.375 → 15, 16.125 → 16, 46.125 → 47, 23.625 → 24
    expect(boxes.selection).toEqual({ x: 15, y: 16, width: 32, height: 8 });
  });

  it('returns null when the selection is off screen', () => {
    expect(cropBoxes({ x: 0, y: -400, width: 100, height: 300 }, viewport, { width: 1000, height: 800 }, 24)).toBeNull();
  });

  it('treats negative padding as none', () => {
    const boxes = cropBoxes({ x: 100, y: 100, width: 10, height: 10 }, viewport, { width: 1000, height: 800 }, -5)!;
    expect(boxes.crop).toEqual(boxes.selection);
  });
});
