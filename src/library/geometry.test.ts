import { describe, expect, it } from 'vitest';
import { fitRect, insetFor, rectToPercent, transformOnto } from './geometry';

describe('rectToPercent', () => {
  it('maps screenshot pixels to percentages', () => {
    expect(rectToPercent({ x: 100, y: 50, width: 200, height: 100 }, { width: 1000, height: 500 })).toEqual({
      left: 10,
      top: 10,
      width: 20,
      height: 20,
    });
  });
  it('clamps to the screenshot', () => {
    const p = rectToPercent({ x: -50, y: 450, width: 200, height: 100 }, { width: 1000, height: 500 });
    expect(p.left).toBe(0);
    expect(p.width).toBeCloseTo(15);
    expect(p.top).toBe(90);
    expect(p.height).toBeCloseTo(10);
  });
  it('covers everything when the size is unknown', () => {
    expect(rectToPercent({ x: 1, y: 1, width: 1, height: 1 }, { width: 0, height: 0 })).toEqual({
      left: 0,
      top: 0,
      width: 100,
      height: 100,
    });
  });
});

describe('insetFor', () => {
  it('builds a clip-path inset', () => {
    expect(insetFor({ left: 10, top: 20, width: 30, height: 40 })).toBe('inset(20% 60% 40% 10%)');
  });
});

describe('fitRect', () => {
  it('fits by width and centres vertically', () => {
    expect(fitRect({ width: 200, height: 100 }, { width: 400, height: 400 })).toEqual({ x: 0, y: 100, width: 400, height: 200 });
  });
  it('fits by height and centres horizontally', () => {
    expect(fitRect({ width: 100, height: 200 }, { width: 400, height: 400 })).toEqual({ x: 100, y: 0, width: 200, height: 400 });
  });
  it('does not scale up past maxScale', () => {
    expect(fitRect({ width: 50, height: 50 }, { width: 400, height: 400 }, 2)).toEqual({ x: 150, y: 150, width: 100, height: 100 });
  });
  it('is empty for empty input', () => {
    expect(fitRect({ width: 0, height: 10 }, { width: 10, height: 10 }).width).toBe(0);
  });
});

describe('transformOnto', () => {
  it('moves a sub-rectangle onto a target box', () => {
    const whole = { x: 100, y: 100, width: 1000, height: 500 };
    const part = { left: 10, top: 20, width: 20, height: 40 }; // 200×200 at (200,200) on screen
    const onto = { x: 300, y: 150, width: 400, height: 400 };
    const t = transformOnto(whole, part, onto);
    expect(t.sx).toBe(2);
    expect(t.sy).toBe(2);
    // The part's top-left (local 100,100) must land on (300,150).
    expect(whole.x + t.x + t.sx * 100).toBe(300);
    expect(whole.y + t.y + t.sy * 100).toBe(150);
  });
});
