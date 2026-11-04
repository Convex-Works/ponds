// The library's URL hash: `#item=<id>` opens a clip, anything else is the grid. Pure.

export interface Route {
  clipId: string | null;
}

export function parseHash(hash: string): Route {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const id = params.get('item')?.trim();
  return { clipId: id ? id : null };
}

export function clipHash(id: string): string {
  return `#item=${encodeURIComponent(id)}`;
}

/** The grid. */
export const HOME_HASH = '#';
