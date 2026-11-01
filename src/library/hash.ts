// The library's URL hash: `#item=<id>` opens an item, anything else is the grid. Pure.

export interface Route {
  itemId: string | null;
}

export function parseHash(hash: string): Route {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const id = params.get('item')?.trim();
  return { itemId: id ? id : null };
}

export function itemHash(id: string): string {
  return `#item=${encodeURIComponent(id)}`;
}

/** The grid. */
export const HOME_HASH = '#';
