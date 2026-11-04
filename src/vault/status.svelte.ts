// Live vault status for the onboarding and settings pages, and whether this
// browser can open a folder at all. Call during component initialisation.

import { on, request, type VaultStatus } from '../shared/messages';
import { detectBrowser, folderAccessHelp, folderEnvironment, type BrowserName, type FolderHelp } from './browser-support';

export interface VaultHandle {
  /** null until the offscreen document has answered. */
  readonly status: VaultStatus | null;
  /** Set when asking for the status failed. */
  readonly error: string | null;
  set(status: VaultStatus): void;
  refresh(): Promise<void>;
}

export function createVaultStatus(): VaultHandle {
  let status = $state.raw<VaultStatus | null>(null);
  let error = $state<string | null>(null);
  let heardEvent = false;

  async function refresh(): Promise<void> {
    heardEvent = false;
    try {
      const next = await request('vault/status', { to: 'offscreen' });
      // An event may arrive before the reply; the event is newer.
      if (next && !heardEvent) status = next;
      error = null;
    } catch {
      error = 'The library folder’s status couldn’t be read.';
    }
  }

  $effect(() => {
    const off = on('event/vault', (event) => {
      heardEvent = true;
      status = event.status;
    });
    void refresh();
    return off;
  });

  return {
    get status() {
      return status;
    },
    get error() {
      return error;
    },
    set(next) {
      status = next;
    },
    refresh,
  };
}

/** Help for browsers that can't open a folder; `help` is null where Ponds works. */
export function createFolderHelp(): { readonly help: FolderHelp | null } {
  const environment = folderEnvironment(navigator, window);
  let name = $state<BrowserName>('unknown');
  // The browser's name only picks the wording; the API's presence decides.
  $effect(() => {
    detectBrowser(navigator).then(
      (detected) => (name = detected),
      () => {},
    );
  });
  const help = $derived(folderAccessHelp(name, environment));
  return {
    get help() {
      return help;
    },
  };
}
