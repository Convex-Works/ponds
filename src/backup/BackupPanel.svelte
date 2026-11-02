<script lang="ts">
  import { onMount } from 'svelte';
  import { request } from '../shared/messages';
  import Button from '../shell/Button.svelte';
  import { readHistory, readManifest, type Manifest } from './format';
  import { connectFolder, disconnectFolder } from './service';
  import { createBackupStatus } from './status.svelte';
  import { detectBrowser, folderAccessHelp, folderEnvironment, type BrowserName } from './browser-support';

  const status = createBackupStatus();
  const config = $derived(status.value?.config);
  const environment = folderEnvironment(navigator, window);
  let detectedBrowser = $state<BrowserName>('unknown');
  const help = $derived(folderAccessHelp(detectedBrowser, environment));
  const supported = $derived(help === null);
  let working = $state(false);
  let error = $state<string | null>(null);
  let result = $state<string | null>(null);
  let candidate = $state.raw<{ folder: FileSystemDirectoryHandle; manifest: Manifest; versions: Manifest[] } | null>(null);
  let version = $state(0);
  const selected = $derived(candidate?.versions[version]);
  const disabled = $derived(working || !!config?.saving);
  onMount(() => {
    // Detection only personalizes instructions and never blocks the setup controls.
    void detectBrowser(navigator).then(
      (name) => { detectedBrowser = name; },
      () => { detectedBrowser = 'unknown'; },
    );
    return status.start();
  });

  async function kick() {
    if (!await request('backup/kick', { to: 'offscreen', force: true })) throw new Error('Backup could not start. Try again.');
  }

  async function connect(folder: FileSystemDirectoryHandle, manifest: Manifest | null, restore = manifest) {
    const count = await connectFolder(folder, manifest, restore);
    candidate = null;
    await status.refresh();
    result = manifest ? `${count} ${count === 1 ? 'clip updated' : 'clips updated'}. This folder will receive future backups.` : 'Folder connected. Your first backup is starting.';
    await kick();
    if (manifest) void request('embed/kick', { to: 'offscreen' }).catch(() => {});
    await status.refresh();
  }

  async function choose() {
    error = result = null;
    working = true;
    try {
      // Keep the picker directly in the click handler's activation, before any other await.
      const folder = await window.showDirectoryPicker({ id: 'ponds-backup', startIn: 'documents', mode: 'readwrite' });
      const manifest = await readManifest(folder);
      if (manifest) {
        candidate = { folder, manifest, versions: [manifest, ...await readHistory(folder)] };
        version = 0;
      }
      else await connect(folder, null);
    } catch (e) { if (!(e instanceof DOMException && e.name === 'AbortError')) error = message(e); }
    finally { working = false; }
  }

  async function restore() {
    if (!candidate) return;
    working = true;
    error = result = null;
    try { await connect(candidate.folder, candidate.manifest, selected); }
    catch (e) { error = message(e); }
    finally { working = false; }
  }

  async function save() {
    if (!config) return;
    error = result = null;
    working = true;
    try {
      // The cached handle lets permission renewal start from this user gesture.
      const permission = await config.folder.requestPermission({ mode: 'readwrite' });
      if (permission !== 'granted') throw new Error('Folder access was not granted. Your clips are still saved in this browser.');
      await kick();
      await status.refresh();
    } catch (e) { error = message(e); }
    finally { working = false; }
  }

  async function stop() {
    working = true;
    error = result = null;
    try { await disconnectFolder(); await status.refresh(); candidate = null; result = 'Automatic backups stopped. Existing backup files were kept.'; }
    catch (e) { error = message(e); }
    finally { working = false; }
  }
  const message = (e: unknown) => e instanceof Error ? e.message : String(e);
</script>

<div class="max-w-[60ch]">
  <p class="text-ink">Keep a copy of your library outside the browser, so it survives removing Ponds.</p>
  <p class="mt-2">Create a Ponds folder in Documents, or choose a folder in iCloud Drive, Dropbox, or another synced location. Choose an existing Ponds backup to continue your library.</p>

  {#if help}
    <div class="mt-4" role="status">
      <p class="text-ink">{help.message}</p>
      {#if help.settingsUrl}
        <ol class="mt-2 list-decimal space-y-1 pl-5">
          <li>Open <code class="break-all text-ink">{help.settingsUrl}</code> in the address bar.</li>
          {#each help.steps ?? [] as step}<li>{step}</li>{/each}
        </ol>
      {/if}
      <p class="mt-3 text-[13px]">{help.detail}</p>
    </div>
  {:else if status.value === null}
    <p class="mt-4" role="status">{status.error ?? 'Checking backup folder…'}</p>
  {:else}
    {#if candidate}
      <div class="mt-5 border border-rule p-4">
        <p class="font-medium text-ink">Continue from “{candidate.folder.name}”</p>
        <p class="mt-1">{selected?.entries.filter((entry) => entry.item.deletedAt === null).length ?? 0} clips · {new Date(selected?.savedAt ?? 0).toLocaleString()}</p>
        {#if candidate.versions.length > 1}
          <label class="mt-3 block text-[13px]">
            Backup version
            <select bind:value={version} disabled={disabled} class="mt-1 block w-full rounded-card border border-rule bg-canvas p-2 text-ink">
              {#each candidate.versions as saved, index}
                <option value={index}>{new Date(saved.savedAt).toLocaleString()}{index === 0 ? ' (latest)' : ''}</option>
              {/each}
            </select>
          </label>
        {/if}
        <p class="mt-2 text-[13px]">Clips are merged into this library. Newer local edits are kept. Future backups will be saved to this folder.</p>
        <div class="mt-4 flex flex-wrap gap-2">
          <Button variant="primary" disabled={disabled} onclick={restore}>{working ? 'Restoring…' : 'Continue from backup'}</Button>
          <Button variant="quiet" disabled={disabled} onclick={() => candidate = null}>Cancel</Button>
        </div>
      </div>
    {:else}
      <div class="mt-5 flex flex-wrap gap-2">
        <Button variant={config ? 'secondary' : 'primary'} disabled={disabled} onclick={choose}>
          {working ? 'Working…' : config ? 'Change or restore folder' : 'Choose backup folder'}
        </Button>
        {#if config}
          <Button disabled={disabled} onclick={save}>{config.needsPermission ? 'Allow folder access' : 'Back up now'}</Button>
          <Button variant="quiet" disabled={disabled} onclick={stop}>Stop backups</Button>
        {/if}
      </div>
    {/if}
    {#if config}
      <div class="mt-4 text-[13px]" role="status">
        <p class="text-ink">Folder: {config.folder.name}</p>
        {#if config.saving}<p>Saving your backup…</p>
        {:else if config.error}<p>{config.error}</p>
        {:else if config.lastSaved}
          <p>Last backup: {new Date(config.lastSaved).toLocaleString()}{config.savedRevision !== status.value.revision ? ' · Changes waiting to back up' : ''}</p>
        {:else}<p>Waiting for the first backup.</p>{/if}
      </div>
    {/if}
  {/if}
  {#if error}<p class="mt-3 text-[13px] text-ink" role="alert">{error}</p>{/if}
  {#if result}<p class="mt-3 text-[13px] text-ink" role="status">{result}</p>{/if}
  <p class="mt-4 text-[12px] text-faint">
    {#if config && supported}Changes back up about once a minute while your browser is running and folder access is allowed. The five most recent versions are kept. This is a backup, not a way to sync two active libraries. Backups are unencrypted; anyone with access to the folder can read them.
    {:else if supported}You can set this up later in Settings. Until then, removing Ponds deletes the library stored in this browser.
    {:else}Folder backups need browser support and folder access. Removing Ponds deletes the library stored in this browser.{/if}
  </p>
</div>
