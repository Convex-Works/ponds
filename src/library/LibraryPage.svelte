<script lang="ts">
  import Detail from './Detail.svelte';
  import BackupNotice from '@/backup/BackupNotice.svelte';
  import DropZone from './DropZone.svelte';
  import EmptyLibrary from './EmptyLibrary.svelte';
  import { formatCount } from './format';
  import Grid from './Grid.svelte';
  import Header from './Header.svelte';
  import { library } from './library.svelte';
  import ModelNote from './ModelNote.svelte';
  import { route } from './route.svelte';

  $effect(() => library.start());

  const searching = $derived(library.results !== null && library.query.trim() !== '');

  // Keep the grid's scroll position while an item is open; start items at the top.
  let homeScroll = 0;
  function onScroll() {
    if (route.itemId === null && !searching) homeScroll = window.scrollY;
  }
  $effect(() => {
    const id = route.itemId;
    window.scrollTo({ top: id === null ? homeScroll : 0, behavior: 'instant' });
  });
  $effect(() => {
    if (searching) window.scrollTo({ top: 0, behavior: 'instant' });
  });
</script>

<svelte:window onscroll={onScroll} />

<DropZone />
<Header />
<ModelNote />
<BackupNotice />

<main>
  {#if route.itemId !== null}
    <Detail id={route.itemId} />
  {/if}

  <!-- The grid stays mounted behind an open item, so going back keeps its place. -->
  <div hidden={route.itemId !== null}>
    {#if library.loadError}
      <p class="px-4 py-24 text-sm text-muted sm:px-8">The library couldn’t be read: {library.loadError}</p>
    {:else if library.loaded && library.items.length === 0}
      <EmptyLibrary />
    {:else if library.loaded}
      {#if searching && library.results}
        <section class="px-4 pt-6 pb-16 sm:px-8" aria-labelledby="results-heading">
          <h1 id="results-heading" class="mb-6 text-xs text-muted" aria-live="polite">
            {formatCount(library.results.length, 'clip', 'clips')} for “{library.resultsFor}”
          </h1>
          {#if library.results.length === 0}
            <p class="max-w-md text-sm leading-relaxed text-muted">
              Nothing matches. Try other words, or describe what it looks like.
            </p>
          {:else}
            {#key library.resultsFor}
              <Grid items={library.results} label="Search results" />
            {/key}
          {/if}
        </section>
      {/if}
      <section class="px-4 pt-6 pb-16 sm:px-8" hidden={searching} aria-label="All clips">
        <Grid items={library.items} label="All clips, newest first" />
      </section>
    {/if}
  </div>
</main>
