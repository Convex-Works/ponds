// Hash router: `#item=<id>` is the detail view, anything else the grid.
// Links are plain `<a href="#item=…">`, so back/forward, new tabs and the
// background's `library/open {clipId}` all work without special cases.

import { parseHash } from './hash';

interface Stamp {
  pondsIndex: number;
}

class Router {
  clipId = $state<string | null>(parseHash(location.hash).clipId);
  /** Position of the current entry in this tab's history, 0 for the first one we saw. */
  #index = 0;

  constructor() {
    history.scrollRestoration = 'manual';
    this.#index = this.#stamp(0);
    window.addEventListener('hashchange', () => {
      this.#index = this.#stamp(this.#index + 1);
      this.clipId = parseHash(location.hash).clipId;
    });
  }

  /** Back to the grid: a real "back" when we came from inside the library, else replace. */
  close(): void {
    if (this.clipId === null) return;
    if (this.#index > 0) history.back();
    else location.replace('#');
  }

  /** Shows the grid now (used when a search starts from the detail view). */
  home(): void {
    if (this.clipId !== null) location.hash = '';
  }

  /** Labels a fresh history entry with its position; returns the entry's position. */
  #stamp(next: number): number {
    const state = history.state as Partial<Stamp> | null;
    if (typeof state?.pondsIndex === 'number') return state.pondsIndex;
    history.replaceState({ ...(state ?? {}), pondsIndex: next } satisfies Stamp, '');
    return next;
  }
}

export const route = new Router();
