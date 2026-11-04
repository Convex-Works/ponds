import { describe, expect, it } from 'vitest';
import { clipHash, parseHash } from './hash';

describe('parseHash', () => {
  it('reads a clip id', () => {
    expect(parseHash('#item=0190-abc')).toEqual({ clipId: '0190-abc' });
  });
  it('is the grid otherwise', () => {
    expect(parseHash('')).toEqual({ clipId: null });
    expect(parseHash('#')).toEqual({ clipId: null });
    expect(parseHash('#item=')).toEqual({ clipId: null });
    expect(parseHash('#other=1')).toEqual({ clipId: null });
  });
  it('round-trips through clipHash', () => {
    expect(parseHash(clipHash('a b/c'))).toEqual({ clipId: 'a b/c' });
  });
});
