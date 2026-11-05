import { describe, expect, it } from 'vitest';
import { wrapLines } from './card';

const fits = (line: string) => line.length <= 10;

describe('wrapLines', () => {
  it('breaks at spaces and keeps the post’s own line breaks and blank lines', () => {
    expect(wrapLines('one two three\n\nfour', fits, 10)).toEqual(['one two', 'three', '', 'four']);
  });

  it('breaks a word wider than the card', () => {
    expect(wrapLines('https://example.test/long', fits, 10)).toEqual(['https://ex', 'ample.test', '/long']);
  });

  it('cuts at the last line and says so', () => {
    expect(wrapLines('aaaa bbbb cccc dddd', (l) => l.length <= 4, 3)).toEqual(['aaaa', 'bbbb', 'cc…']);
  });
});
