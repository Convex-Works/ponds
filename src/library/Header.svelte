<script lang="ts">
  import { HOME_HASH } from './hash';
  import { browser } from 'wxt/browser';
  import { formatCount } from './format';
  import { library } from './library.svelte';
  import SearchBar from './SearchBar.svelte';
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
      {#if library.loaded && library.items.length}
        <span class="hidden tabular-nums sm:inline">{formatCount(library.items.length, 'clip', 'clips')}</span>
      {/if}
      <button type="button" class="hover:text-ink" onclick={() => browser.runtime.openOptionsPage()}>Settings</button>
    </div>
  </div>
</header>
