import { describe, expect, it } from 'vitest';
import { UrlPool } from './urls';

function setup(keep = 2) {
  const revoked: string[] = [];
  let n = 0;
  const pool = new UrlPool(
    {
      load: async (key) => (key.startsWith('missing') ? undefined : new Blob([key])),
      create: () => `blob:${++n}`,
      revoke: (url) => revoked.push(url),
    },
    keep,
  );
  return { pool, revoked };
}

describe('UrlPool', () => {
  it('shares one URL between holders', async () => {
    const { pool } = setup();
    const [a, b] = await Promise.all([pool.acquire('x'), pool.acquire('x')]);
    expect(a).toBe('blob:1');
    expect(b).toBe('blob:1');
  });

  it('keeps a few released URLs and revokes the oldest beyond that', async () => {
    const { pool, revoked } = setup(2);
    for (const k of ['a', 'b', 'c']) await pool.acquire(k);
    pool.release('a');
    pool.release('b');
    expect(revoked).toEqual([]);
    pool.release('c');
    expect(revoked).toEqual(['blob:1']);
    expect(pool.size).toBe(2);
  });

  it('reuses an idle URL instead of loading again', async () => {
    const { pool } = setup(2);
    await pool.acquire('a');
    pool.release('a');
    expect(await pool.acquire('a')).toBe('blob:1');
  });

  it('never revokes a URL that is still held', async () => {
    const { pool, revoked } = setup(0);
    await pool.acquire('a');
    await pool.acquire('a');
    pool.release('a');
    expect(revoked).toEqual([]);
    pool.release('a');
    expect(revoked).toEqual(['blob:1']);
  });

  it('revokes a URL that arrives after it was evicted', async () => {
    const { pool, revoked } = setup(0);
    const pending = pool.acquire('a');
    pool.release('a');
    expect(await pending).toBeUndefined();
    expect(revoked).toEqual(['blob:1']);
    expect(pool.size).toBe(0);
  });

  it('resolves undefined when there is no image, and tries again next time', async () => {
    let calls = 0;
    const pool = new UrlPool({ load: async () => (calls++ ? new Blob(['x']) : undefined), create: () => 'blob:x', revoke: () => {} });
    expect(await pool.acquire('a')).toBeUndefined();
    expect(pool.size).toBe(0);
    expect(await pool.acquire('a')).toBe('blob:x');
  });

  it('drops keys by prefix on request', async () => {
    const { pool, revoked } = setup();
    await pool.acquire('a:1:image');
    await pool.acquire('a:viewport');
    await pool.acquire('b:1:image');
    pool.drop('a:');
    expect(revoked).toEqual(['blob:1', 'blob:2']);
    expect(pool.size).toBe(1);
    pool.release('a:1:image'); // no-op, no throw
  });
});
