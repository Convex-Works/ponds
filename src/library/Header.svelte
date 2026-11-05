<script lang="ts">
  import { HOME_HASH } from './hash';
  import { browser } from 'wxt/browser';
  import ProgressBar from '@/shell/ProgressBar.svelte';
  import { formatCount, formatNumber } from './format';
  import { library } from './library.svelte';
  import SearchBar from './SearchBar.svelte';

  /** Indexing that ends this quickly isn't worth mentioning. */
  const SHOW_AFTER = 1000;

  const progress = $derived(library.indexing);
  const busy = $derived(progress !== null);
  let shown = $state(false);
  $effect(() => {
    if (!busy) {
      shown = false;
      return;
    }
    const timer = setTimeout(() => (shown = true), SHOW_AFTER);
    return () => clearTimeout(timer);
  });

  const percent = $derived(progress && progress.total > 0 ? Math.min(100, (progress.done / progress.total) * 100) : null);
</script>

<header class="sticky top-0 z-10 border-b border-rule bg-canvas">
  <div class="flex h-14 items-center gap-4 px-4 sm:gap-8 sm:px-8">
    <a href={HOME_HASH} class="shrink-0 text-[0.9375rem] font-semibold tracking-tight text-ink" onclick={() => library.clearQuery()}>
      Ponds
    </a>
    <div class="min-w-0 flex-1 sm:max-w-md">
      <SearchBar />
    </div>
    <div class="ml-auto flex shrink-0 items-center gap-5 text-xs text-muted">
      {#if shown && progress}
        <span class="hidden tabular-nums sm:inline" role="status">
          {#if progress.phase === 'scanning' && progress.total === 0}
            Reading folder…
          {:else if progress.phase === 'scanning'}
            Reading {formatNumber(progress.done)} of {formatCount(progress.total, 'image', 'images')}
          {:else}
            Updating search, {formatNumber(progress.done)} of {formatNumber(progress.total)}
          {/if}
        </span>
      {:else if library.loaded && library.clips.length}
        <span class="hidden tabular-nums sm:inline">{formatCount(library.clips.length, 'clip', 'clips')}</span>
      {/if}
      <button type="button" class="hover:text-ink" onclick={() => browser.runtime.openOptionsPage()}>Settings</button>
    </div>
  </div>
  {#if shown && progress}
    <!-- Over the header's bottom border. -->
    <div class="absolute inset-x-0 -bottom-px">
      <ProgressBar value={percent} label={progress.phase === 'scanning' ? 'Reading images' : 'Updating search'} thickness={1} />
    </div>
  {/if}
</header>
