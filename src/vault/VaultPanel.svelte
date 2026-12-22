<script lang="ts">
  // The library folder on the onboarding and settings pages: what it is,
  // choosing one, and its state once chosen.
  import { formatCount as count } from '../library/format';
  import Button from '../shell/Button.svelte';
  import { allowAccess, chooseVault } from './client';
  import FolderHelp from './FolderHelp.svelte';
  import { createFolderHelp, type VaultHandle } from './status.svelte';

  let { vault }: { vault: VaultHandle } = $props();

  const folderHelp = createFolderHelp();
  const status = $derived(vault.status);
  let working = $state(false);
  let error = $state<string | null>(null);

  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

  // Both open a browser prompt, so they must run straight from the click.
  async function choose() {
    error = null;
    working = true;
    try {
      const next = await chooseVault();
      if (next) vault.set(next);
    } catch (e) {
      error = message(e);
    } finally {
      working = false;
    }
  }

  async function allow() {
    error = null;
    working = true;
    try {
      if (!(await allowAccess())) error = 'Folder access wasn’t allowed.';
      await vault.refresh();
    } catch (e) {
      error = message(e);
    } finally {
      working = false;
    }
  }
</script>

<div class="max-w-[60ch]">
  {#if folderHelp.help}
    <FolderHelp help={folderHelp.help} />
  {:else}
    {#if !status}
      <p role="status">{vault.error ?? 'Checking the library folder…'}</p>
    {:else if status.state === 'none'}
      <p class="text-ink">
        Ponds keeps your clips as ordinary images and videos in a folder you choose. Open, rename or add them any time.
      </p>
      <p class="mt-2">
        A new Ponds folder in Documents works well, or one in iCloud Drive or Dropbox to sync it. Use it from one browser
        at a time.
      </p>
      <div class="mt-5">
        <Button variant="primary" disabled={working} onclick={choose}>{working ? 'Opening…' : 'Choose a folder'}</Button>
      </div>
      {#if status.queued}
        <p class="mt-3 text-[13px]">{count(status.queued, 'clip', 'clips')} you’ve saved so far will go there.</p>
      {/if}
    {:else}
      <dl class="grid max-w-[440px] grid-cols-[120px_1fr] gap-y-2.5" aria-live="polite">
        <dt>Folder</dt>
        <dd class="break-all text-ink">{status.name}</dd>
        <dt>Status</dt>
        <dd class="text-ink">
          {#if status.state === 'ready'}
            Connected
          {:else if status.state === 'locked'}
            <span class="flex flex-wrap items-center gap-3">
              Needs your permission again
              <Button size="sm" disabled={working} onclick={allow}>Allow access</Button>
            </span>
          {:else}
            <span class="flex flex-wrap items-center gap-3">
              Can’t be found
              <Button size="sm" disabled={working} onclick={choose}>Choose again</Button>
            </span>
            <span class="mt-1 block text-[13px] text-faint">
              It may have been moved, renamed or disconnected.
            </span>
          {/if}
        </dd>
        {#if status.queued}
          <dt>Waiting</dt>
          <dd class="text-ink">{count(status.queued, 'clip', 'clips')} to save to the folder</dd>
        {/if}
        {#if status.damaged}
          <dt>Unreadable</dt>
          <dd class="text-ink">Ponds couldn’t read the details of {count(status.damaged, 'clip', 'clips')}. Nothing was changed.</dd>
        {/if}
      </dl>
      <div class="mt-5">
        <Button disabled={working} onclick={choose}>Choose another folder</Button>
      </div>
      <p class="mt-3 text-[13px] text-faint">
        Clips in this folder won’t move to the new one.
      </p>
    {/if}
    {#if error}<p class="mt-3 text-[13px] text-ink" role="alert">{error}</p>{/if}
  {/if}
</div>
