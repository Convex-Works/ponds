<script lang="ts">
  import { onMount } from 'svelte';
  import { browser } from 'wxt/browser';
  import { createBackupStatus } from './status.svelte';
  const status = createBackupStatus();
  const config = $derived(status.value?.config);
  onMount(status.start);
</script>

{#if status.value && (!config || config.error)}
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule px-4 py-2 text-xs text-muted sm:px-8" role="status">
    <span>{config ? 'Backup needs attention. Your latest changes may only be saved in this browser.' : 'Your library has no backup folder. Removing Ponds will delete the clips saved in this browser.'}</span>
    <button type="button" class="text-ink underline underline-offset-2" onclick={() => browser.runtime.openOptionsPage()}>{config ? 'Check backup' : 'Set up backup'}</button>
  </div>
{/if}
