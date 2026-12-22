import { describe, expect, it } from 'vitest';
import { barSpot, clock } from './recording';

describe('clock', () => {
  it('reads whole seconds as m:ss', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(7.9)).toBe('0:07');
    expect(clock(60)).toBe('1:00');
    expect(clock(-1)).toBe('0:00');
  });
});

describe('barSpot', () => {
  const viewport = { width: 1000, height: 800 };
  const bar = { width: 200, height: 30 };

  it('goes below the area, centred', () => {
    expect(barSpot({ x: 100, y: 100, width: 400, height: 300 }, bar, viewport)).toEqual({ x: 200, y: 410 });
  });

  it('goes above when there is no room below', () => {
    expect(barSpot({ x: 100, y: 300, width: 400, height: 480 }, bar, viewport)).toEqual({ x: 200, y: 260 });
  });

  it('stays inside the viewport sideways', () => {
    expect(barSpot({ x: 900, y: 100, width: 100, height: 100 }, bar, viewport)?.x).toBe(792);
    expect(barSpot({ x: 0, y: 100, width: 50, height: 100 }, bar, viewport)?.x).toBe(8);
  });

  it('gives null when the area fills the viewport', () => {
    expect(barSpot({ x: 0, y: 0, width: 1000, height: 800 }, bar, viewport)).toBeNull();
  });
});
