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
  {#if library.query.trim()}
    <p class="border-b border-rule px-4 py-2 text-xs text-muted sm:px-8" role="status">
      These results match your words only. This browser can’t search by meaning.
    </p>
  {/if}
{:else if status?.state === 'downloading'}
  <div class="border-b border-rule px-4 py-2 text-xs text-muted sm:px-8" role="status">
    <span>
      Setting up search{#if status.progress}, {formatBytes(status.progress.loaded)} of {formatBytes(
          status.progress.total,
        )}{/if}. Search by words works in the meantime.
    </span>
    {#if percent !== null}
      <span
        class="mt-1.5 block h-px w-full max-w-xs bg-rule"
        role="progressbar"
        aria-label="Setting up search"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span class="block h-px bg-ink" style:width="{percent}%"></span>
      </span>
    {/if}
  </div>
{/if}
