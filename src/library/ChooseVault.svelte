<script lang="ts">
  // The library before a folder is chosen: Ponds needs one to keep clips in.
  import Button from '../shell/Button.svelte';
  import { chooseVault } from '../vault/client';
  import { formatCount } from './format';
  import { library } from './library.svelte';

  let working = $state(false);
  let error = $state<string | null>(null);
  const queued = $derived(library.vault?.queued ?? 0);

  // Opens the folder picker, so it runs straight from the click.
  async function choose() {
    error = null;
    working = true;
    try {
      if (await chooseVault()) await library.refreshVault();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      working = false;
    }
  }
</script>

<section class="mx-auto max-w-[34rem] px-4 pt-[18vh] pb-24 sm:px-8" aria-labelledby="choose-heading">
  <h1 id="choose-heading" class="text-lg text-ink">Choose a folder for your library</h1>
  <div class="mt-4 space-y-3 text-sm leading-relaxed text-muted">
    <p>Ponds keeps your clips as ordinary images and videos in a folder you choose. Open, rename or add them any time.</p>
    <p>A new Ponds folder in Documents works well, or one in iCloud Drive or Dropbox to sync it. Use it from one browser at a time.</p>
    {#if queued}
      <p>{formatCount(queued, 'clip', 'clips')} you’ve saved so far will go there.</p>
    {/if}
  </div>
  <div class="mt-6">
    <Button variant="primary" size="lg" disabled={working} onclick={choose}>{working ? 'Opening…' : 'Choose a folder'}</Button>
  </div>
  {#if error}<p class="mt-3 text-xs text-ink" role="alert">{error}</p>{/if}
</section>
