// The offscreen document: runs EmbeddingGemma 2 on WebGPU and embeds items
// in the background. Created on demand by the background (see
// background/offscreen.ts). Only `chrome.runtime` is available here, but
// IndexedDB and the Cache API work (same extension origin).

import { emit, handle } from '@/shared/messages';
import { embedQuery, getStatus, onStatus, startLoad } from '@/embedding/model';
import { kickQueue } from '@/embedding/queue';
import { runBackup } from '@/backup/service';

let backupJob: Promise<void> | undefined;

onStatus((status) => {
  emit('event/model', { status });
  if (status.state === 'ready') kickQueue();
});

handle('offscreen', {
  'backup/kick': ({ force }) => {
    if (!backupJob) backupJob = runBackup(force).catch((error) => console.warn('[ponds] backup failed', error)).finally(() => { backupJob = undefined; });
    return true;
  },
  'model/status': () => getStatus(),
  'model/load': () => startLoad(),
  'embed/kick': () => {
    kickQueue();
  },
  'embed/query': async ({ text }) => {
    try {
      return { vector: Array.from(await embedQuery(text)) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  },
});
