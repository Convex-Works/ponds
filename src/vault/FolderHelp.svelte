<script lang="ts">
  // Why this browser can't open a library folder, and what to do instead.
  import type { FolderHelp } from './browser-support';

  let { help }: { help: FolderHelp } = $props();
</script>

<div role="status">
  <p class="text-ink">{help.message}</p>
  {#if help.settingsUrl}
    <ol class="mt-2 list-decimal space-y-1 pl-5">
      <li>Open <code class="break-all text-ink">{help.settingsUrl}</code> in the address bar.</li>
      {#each help.steps ?? [] as step (step)}<li>{step}</li>{/each}
    </ol>
  {/if}
  {#if help.detail}<p class="mt-3 text-[13px]">{help.detail}</p>{/if}
</div>
