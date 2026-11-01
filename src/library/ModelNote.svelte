<script lang="ts">
  import { formatBytes } from './format';
  import { library } from './library.svelte';

  const status = $derived(library.model);
  const percent = $derived.by(() => {
    const p = status?.progress;
    return p && p.total > 0 ? Math.min(100, Math.round((p.loaded / p.total) * 100)) : null;
  });
</script>

{#if status?.state === 'unsupported'}
  <p class="border-b border-rule px-4 py-2 text-xs text-muted sm:px-8" role="status">
    This browser can’t run the search model because WebGPU isn’t available, so search by meaning and similar items
    are off. Search by words still works.
  </p>
{:else if status?.state === 'downloading'}
  <div class="border-b border-rule px-4 py-2 text-xs text-muted sm:px-8" role="status">
    <span>
      Downloading the search model{#if status.progress}, {formatBytes(status.progress.loaded)} of {formatBytes(
          status.progress.total,
        )}{/if}. Search by words works in the meantime.
    </span>
    {#if percent !== null}
      <span
        class="mt-1.5 block h-px w-full max-w-xs bg-rule"
        role="progressbar"
        aria-label="Model download"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span class="block h-px bg-ink" style:width="{percent}%"></span>
      </span>
    {/if}
  </div>
{/if}
