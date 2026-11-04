<script lang="ts">
  import { browser } from 'wxt/browser';
  import { isMacPlatform, shortcutKeys } from './format';
  import { library } from './library.svelte';

  const mac = isMacPlatform();
  // Show the manifest default until Chrome tells us the real binding.
  let keys = $state<string[]>(shortcutKeys(mac ? 'MacCtrl+Period' : 'Ctrl+Period', mac));
  const spoken = $derived(keys.join(mac ? ' ' : ' + '));
  const folder = $derived(library.vault?.name);

  $effect(() => {
    browser.commands.getAll().then(
      (commands) => {
        const command = commands.find((c) => c.name === 'start-selection');
        if (command) keys = shortcutKeys(command.shortcut, mac);
      },
      () => {},
    );
  });

  function openShortcuts(event: MouseEvent) {
    event.preventDefault();
    void browser.tabs.create({ url: 'chrome://extensions/shortcuts' });
  }
</script>

<section class="mx-auto max-w-[34rem] px-4 pt-[18vh] pb-24 sm:px-8" aria-labelledby="empty-heading">
  {#if keys.length}
    <p class="mb-10 flex items-center gap-2" aria-hidden="true">
      {#each keys as key, i (i)}
        <span class="keycap grid place-items-center rounded-card border border-ink px-3 text-2xl text-ink">{key}</span>
      {/each}
    </p>
  {/if}
  <h1 id="empty-heading" class="text-lg text-ink">Nothing clipped yet</h1>
  <div class="mt-4 space-y-3 text-sm leading-relaxed text-muted">
    {#if keys.length}
      <p>
        On any page, press <kbd class="font-sans text-ink">{spoken}</kbd> and point at what you want to keep: an image,
        a button, a paragraph, a whole section. Click it, add a note if you like, and press Enter. It shows up here.
      </p>
    {:else}
      <p>
        The shortcut for clipping isn’t set.
        <a href="chrome://extensions/shortcuts" onclick={openShortcuts} class="text-ink underline underline-offset-4"
          >Choose one in Chrome’s shortcut settings</a
        >, then press it on any page and point at what you want to keep.
      </p>
    {/if}
    <p>To keep the whole visible page, click Ponds in the toolbar and choose Clip page.</p>
    <p>
      You can also drop image files anywhere on this page, or put images into {folder ? `“${folder}”` : 'your library folder'}
      in {mac ? 'Finder' : 'File Explorer'}. Any image in the folder shows up here.
    </p>
  </div>
</section>

<style>
  /* Fixed in px so the keys stay square whatever the root size. */
  .keycap {
    height: 56px;
    min-width: 56px;
  }
</style>
