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

  it('resolves undefined when there is no image', async () => {
    const { pool } = setup();
    expect(await pool.acquire('missing')).toBeUndefined();
  });

  it('drops a key on request', async () => {
    const { pool, revoked } = setup();
    await pool.acquire('a');
    pool.drop('a');
    expect(revoked).toEqual(['blob:1']);
    pool.release('a'); // no-op, no throw
  });
});
