import { describe, expect, it } from 'vitest';
import { itemHash, parseHash } from './hash';

describe('parseHash', () => {
  it('reads an item id', () => {
    expect(parseHash('#item=0190-abc')).toEqual({ itemId: '0190-abc' });
  });
  it('is the grid otherwise', () => {
    expect(parseHash('')).toEqual({ itemId: null });
    expect(parseHash('#')).toEqual({ itemId: null });
    expect(parseHash('#item=')).toEqual({ itemId: null });
    expect(parseHash('#other=1')).toEqual({ itemId: null });
  });
  it('round-trips through itemHash', () => {
    expect(parseHash(itemHash('a b/c'))).toEqual({ itemId: 'a b/c' });
  });
});
