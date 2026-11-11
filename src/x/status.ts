// What a sync and a clipped post say to the user, in Settings and on X. Pure.

import type { XClipped, XSync } from '../shared/messages';

export interface Status {
  title: string;
  detail: string;
  tone?: 'danger';
}

const count = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

export function syncStatus(sync: XSync): Status {
  const added = `${count(sync.saved, 'clip')} added`;
  const result = sync.failed ? `${added} · ${count(sync.failed, 'clip')} couldn’t be saved` : added;
  if (sync.state === 'failed') return { title: 'Sync didn’t finish', detail: `${sync.error} ${added}`, tone: 'danger' };
  if (sync.state === 'done') return { title: 'X bookmarks synced', detail: result };
  if (sync.state === 'stopped') return { title: 'Sync stopped', detail: result };
  if (sync.paused) return { title: 'Sync paused', detail: `Go back to the X tab to carry on. ${added}` };
  return { title: 'Syncing X bookmarks', detail: `${count(sync.read, 'post')} read · ${added}` };
}

export function clippedStatus({ saved, failed }: XClipped, text: string): Status {
  if (saved) {
    return { title: saved === 1 ? 'Clipped to Ponds' : `${count(saved, 'clip')} added`, detail: failed ? `${count(failed, 'clip')} couldn’t be saved` : text };
  }
  if (failed) return { title: 'Couldn’t clip this post', detail: 'Sync your X bookmarks to pick it up.', tone: 'danger' };
  return { title: 'Already in your library', detail: text };
}
