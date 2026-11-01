// Live model status for any extension page. Call `createModel()` during
// component initialisation: it subscribes to `event/model` and asks the
// offscreen document for the current status, and cleans up on destroy.

import { on, request, type ModelStatus } from '../shared/messages';
import { summarizeModel, type ModelSummary } from './format';

export interface ModelHandle {
  /** `null` until the first answer arrives. */
  readonly status: ModelStatus | null;
  readonly summary: ModelSummary;
  /** Starts (or retries) the download. Safe to call while loading. */
  load(): Promise<void>;
}

export function createModel(options: { load?: boolean } = {}): ModelHandle {
  let status = $state<ModelStatus | null>(null);
  const summary = $derived(summarizeModel(status));
  let heardEvent = false;

  const settle = (next: ModelStatus | undefined) => {
    // An event may arrive before the reply; the event is newer.
    if (next && !heardEvent) status = next;
  };
  const fail = (error: unknown) => {
    if (!heardEvent) status = { state: 'error', error: error instanceof Error ? error.message : String(error) };
  };

  async function load(): Promise<void> {
    heardEvent = false;
    // Show progress straight away rather than waiting for the first event.
    if (!status || status.state === 'error' || status.state === 'idle') status = { state: 'downloading' };
    try {
      settle(await request('model/load', { to: 'offscreen' }));
    } catch (error) {
      fail(error);
    }
  }

  $effect(() => {
    const off = on('event/model', (event) => {
      heardEvent = true;
      status = event.status;
    });
    if (options.load) void load();
    else request('model/status', { to: 'offscreen' }).then(settle, () => {});
    return off;
  });

  return {
    get status() {
      return status;
    },
    get summary() {
      return summary;
    },
    load,
  };
}
