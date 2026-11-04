// The offscreen document: the only writer of the vault folder (vault/service.ts),
// and where EmbeddingGemma 2 runs on WebGPU to index clips. Created on demand
// by the background (see background/offscreen.ts). Only `chrome.runtime` is
// available here, but IndexedDB and the Cache API work (same extension origin).

import { emit, handle } from '@/shared/messages';
import { embedQuery, getStatus, onStatus, startLoad } from '@/embedding/model';
import { kickQueue } from '@/embedding/queue';
import { deleteClip, kickVault, openVault, startVault, updateClip, vaultStatus } from '@/vault/service';

onStatus((status) => {
  emit('event/model', { status });
  if (status.state === 'ready') kickQueue();
});

handle('offscreen', {
  'vault/status': () => vaultStatus(),
  'vault/kick': () => {
    kickVault();
  },
  'vault/open': () => openVault(),
  'clip/update': ({ id, patch }) => updateClip(id, patch),
  'clip/delete': ({ id }) => deleteClip(id),
  'model/status': () => getStatus(),
  'model/load': () => startLoad(),
  'embed/query': async ({ text }) => {
    try {
      return { vector: Array.from(await embedQuery(text)) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  },
});

startVault();
