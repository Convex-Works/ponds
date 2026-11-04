<script lang="ts">
  import FolderHelp from '@/vault/FolderHelp.svelte';
  import { createFolderHelp } from '@/vault/status.svelte';
  import VaultNotice from '@/vault/VaultNotice.svelte';
  import ChooseVault from './ChooseVault.svelte';
  import Detail from './Detail.svelte';
  import DropZone from './DropZone.svelte';
  import EmptyLibrary from './EmptyLibrary.svelte';
  import { formatCount } from './format';
  import Grid from './Grid.svelte';
  import Header from './Header.svelte';
  import { library } from './library.svelte';
  import ModelNote from './ModelNote.svelte';
  import { route } from './route.svelte';

  $effect(() => library.start());

  const folderHelp = createFolderHelp();
  const noVault = $derived(library.vault?.state === 'none');

  const searching = $derived(library.results !== null && library.query.trim() !== '');

  // Keep the grid's scroll position while a clip is open; start clips at the top.
  let homeScroll = 0;
  function onScroll() {
    if (route.clipId === null && !searching) homeScroll = window.scrollY;
  }
  $effect(() => {
    const id = route.clipId;
    window.scrollTo({ top: id === null ? homeScroll : 0, behavior: 'instant' });
  });
  $effect(() => {
    if (searching) window.scrollTo({ top: 0, behavior: 'instant' });
  });
</script>

<svelte:window onscroll={onScroll} />

{#if folderHelp.help}
  <!-- Without folder access there is no library to show. -->
  <main class="mx-auto max-w-[34rem] px-4 pt-[18vh] pb-24 text-sm leading-relaxed text-muted sm:px-8">
    <h1 class="mb-4 text-lg text-ink">Ponds can’t open a folder in this browser</h1>
    <FolderHelp help={folderHelp.help} />
  </main>
{:else}
  <DropZone />
  <Header />
  <ModelNote />
  <VaultNotice />

  <main>
    {#if route.clipId !== null}
      <Detail id={route.clipId} />
    {/if}

    <!-- The grid stays mounted behind an open clip, so going back keeps its place. -->
    <div hidden={route.clipId !== null}>
      {#if library.loadError}
        <p class="px-4 py-24 text-sm text-muted sm:px-8">The library couldn’t be read: {library.loadError}</p>
      {:else if noVault}
        <ChooseVault />
      {:else if library.loaded && library.clips.length === 0 && library.indexing?.phase === 'scanning'}
        <p class="px-4 py-24 text-sm text-muted sm:px-8" role="status">Reading your library folder…</p>
      {:else if library.loaded && library.vaultChecked && library.clips.length === 0}
        <EmptyLibrary />
      {:else if library.loaded && library.clips.length > 0}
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
                <Grid clips={library.results} label="Search results" />
              {/key}
            {/if}
          </section>
        {/if}
        <section class="px-4 pt-6 pb-16 sm:px-8" hidden={searching} aria-label="All clips">
          <Grid clips={library.clips} label="All clips, newest first" />
        </section>
      {/if}
    </div>
  </main>
{/if}
