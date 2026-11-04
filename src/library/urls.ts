// Object URLs for image blobs, shared between blocks and kept bounded.
// A URL lives while something holds it, then sits in a small recently-used
// pool (so scrolling back or returning to the grid doesn't reload), and is
// revoked when it falls out of the pool. Pure apart from the injected hooks.

export interface UrlPoolHooks {
  load(key: string): Promise<Blob | undefined>;
  create?(blob: Blob): string;
  revoke?(url: string): void;
}

interface Entry {
  refs: number;
  url: string | undefined;
  promise: Promise<string | undefined>;
  dead: boolean;
}

export class UrlPool {
  readonly #entries = new Map<string, Entry>();
  /** Keys with no holders, oldest first (Map keeps insertion order). */
  readonly #idle = new Map<string, true>();
  readonly #hooks: Required<UrlPoolHooks>;

  constructor(
    hooks: UrlPoolHooks,
    /** How many unheld URLs to keep around. */
    readonly keep = 120,
  ) {
    this.#hooks = {
      load: hooks.load,
      create: hooks.create ?? ((blob) => URL.createObjectURL(blob)),
      revoke: hooks.revoke ?? ((url) => URL.revokeObjectURL(url)),
    };
  }

  /**
   * Resolves with a URL for `key`; pair it with `release`. Resolves undefined
   * when there is no image: that holds nothing, so don't release it.
   */
  acquire(key: string): Promise<string | undefined> {
    let entry = this.#entries.get(key);
    if (!entry) {
      const fresh: Entry = { refs: 0, url: undefined, dead: false, promise: Promise.resolve(undefined) };
      // A miss isn't kept, so the next acquire tries again (the folder may be readable by then).
      const miss = () => {
        if (this.#entries.get(key) === fresh) {
          this.#entries.delete(key);
          this.#idle.delete(key);
        }
        return undefined;
      };
      fresh.promise = this.#hooks.load(key).then(
        (blob) => {
          if (!blob) return miss();
          const url = this.#hooks.create(blob);
          if (fresh.dead) {
            this.#hooks.revoke(url);
            return undefined;
          }
          fresh.url = url;
          return url;
        },
        miss,
      );
      entry = fresh;
      this.#entries.set(key, entry);
    }
    entry.refs++;
    this.#idle.delete(key);
    const held = entry;
    return held.promise.then((url) => (held.dead ? undefined : url));
  }

  release(key: string): void {
    const entry = this.#entries.get(key);
    if (!entry || entry.refs === 0) return;
    entry.refs--;
    if (entry.refs > 0) return;
    this.#idle.set(key, true);
    this.#trim();
  }

  /** Forgets every key starting with `prefix` now (e.g. the clip was deleted). Holders keep their string but it stops working. */
  drop(prefix: string): void {
    for (const [key, entry] of [...this.#entries]) if (key.startsWith(prefix)) this.#kill(key, entry);
  }

  /** Number of live URLs, held or idle. */
  get size(): number {
    return this.#entries.size;
  }

  #trim(): void {
    while (this.#idle.size > this.keep) {
      const oldest = this.#idle.keys().next().value as string;
      const entry = this.#entries.get(oldest);
      if (entry) this.#kill(oldest, entry);
      else this.#idle.delete(oldest);
    }
  }

  #kill(key: string, entry: Entry): void {
    entry.dead = true;
    if (entry.url) this.#hooks.revoke(entry.url);
    entry.url = undefined;
    this.#entries.delete(key);
    this.#idle.delete(key);
  }
}
