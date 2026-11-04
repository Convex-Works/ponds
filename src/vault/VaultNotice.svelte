<script lang="ts">
  // A quiet line under the library's header when the folder needs attention.
  import { browser } from 'wxt/browser';
  import { formatCount } from '../library/format';
  import { library } from '../library/library.svelte';
  import { allowAccess } from './client';

  const status = $derived(library.vault);
  const kept = $derived(status?.queued ? ` Clips saved meanwhile are kept: ${formatCount(status.queued, 'clip', 'clips')} so far.` : '');
  let refused = $state(false);
  const NOTICE = 'flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-rule px-4 py-2 text-xs text-muted sm:px-8';

  // Opens Chrome's permission prompt, so it runs straight from the click.
  async function allow() {
    refused = !(await allowAccess().catch(() => false));
    await library.refreshVault();
  }
</script>

{#if status?.state === 'locked'}
  <div class={NOTICE} role="status">
    <span>
      Ponds needs permission to open your library folder “{status.name}” again.{kept}
      {#if refused}Access wasn’t allowed.{/if}
    </span>
    <button type="button" class="text-ink underline underline-offset-2" onclick={allow}>Allow access</button>
  </div>
{:else if status?.state === 'unavailable'}
  <div class={NOTICE} role="status">
    <span>Ponds can’t find your library folder “{status.name}”. It may have been moved, renamed or disconnected.{kept}</span>
    <button type="button" class="text-ink underline underline-offset-2" onclick={() => browser.runtime.openOptionsPage()}
      >Choose it again in Settings</button
    >
  </div>
{/if}
{#if status && status.state !== 'none' && status.damaged > 0}
  <p class={NOTICE} role="status">
    {formatCount(status.damaged, 'clip record', 'clip records')} in the folder couldn’t be read and {status.damaged === 1
      ? 'was'
      : 'were'} left as is.
  </p>
{/if}
