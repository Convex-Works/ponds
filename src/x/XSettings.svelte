<script lang="ts">
  import { onMount } from 'svelte';
  import { browser } from 'wxt/browser';
  import { on, request, type XSync } from '@/shared/messages';
  import { getSettings, setSettings, watchSettings } from '@/shared/settings';
  import Button from '@/shell/Button.svelte';
  import Section from '@/shell/Section.svelte';
  import { X_ACCESS } from './post';

  let clipBookmarks = $state(false);
  let sync = $state<XSync>({ state: 'idle', saved: 0, failed: 0 });

  const clips = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'clip' : 'clips'}`;
  const summary = $derived.by(() => {
    const failed = sync.failed ? ` ${clips(sync.failed)} couldn’t be saved.` : '';
    if (sync.state === 'running') return `Syncing… ${clips(sync.saved)} added.`;
    if (sync.state === 'done') return `Done. ${clips(sync.saved)} added.${failed}`;
    if (sync.state === 'stopped') return `Stopped. ${clips(sync.saved)} added.${failed}`;
    if (sync.state === 'failed') return `${sync.error} ${clips(sync.saved)} added.`;
    return '';
  });

  async function applySetting(wanted: boolean) {
    clipBookmarks = wanted && (await browser.permissions.contains(X_ACCESS));
  }

  onMount(() => {
    void getSettings().then((s) => applySetting(s.clipXBookmarks));
    void request('x/sync/status', { to: 'background' }).then((s) => s && (sync = s));
    const offSettings = watchSettings((s) => void applySetting(s.clipXBookmarks));
    const offSync = on('event/x-sync', (event) => (sync = event.sync));
    return () => {
      offSettings();
      offSync();
    };
  });

  async function toggleClipping(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    // Asked straight from the click: Chrome only shows the prompt for one.
    const allowed = !input.checked || (await browser.permissions.request(X_ACCESS));
    input.checked = input.checked && allowed;
    await setSettings({ clipXBookmarks: input.checked });
  }

  async function startSync() {
    if (!(await browser.permissions.request(X_ACCESS))) return;
    sync = (await request('x/sync/start', { to: 'background' })) ?? sync;
  }
</script>

<Section title="X bookmarks">
  <label class="flex items-center gap-2.5 text-ink">
    <input type="checkbox" checked={clipBookmarks} onchange={toggleClipping} class="accent-ink" />
    Clip posts when you bookmark them
  </label>
  <p class="mt-3 max-w-[52ch]">Each picture in the post becomes a clip. A post without one becomes a card with its text, and a video is saved as a still.</p>
  <p class="mt-3 max-w-[52ch] text-[13px] text-faint">Ponds will ask to read x.com. Reload any X tabs you have open.</p>
</Section>

<Section title="Experimental">
  <div class="flex flex-wrap items-center gap-3">
    {#if sync.state === 'running'}
      <Button size="sm" onclick={() => request('x/sync/stop', { to: 'background' })}>Stop</Button>
    {:else}
      <Button size="sm" onclick={startSync}>Sync X bookmarks</Button>
    {/if}
    {#if summary}<span role="status" class="text-ink">{summary}</span>{/if}
  </div>
  <p class="mt-3 max-w-[52ch]">Clips everything in your X bookmarks. A tab opens and scrolls through them, so keep it in front until it’s done. Posts already in your library are skipped.</p>
</Section>
