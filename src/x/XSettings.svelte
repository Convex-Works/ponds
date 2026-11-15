<script lang="ts">
  import { onMount } from 'svelte';
  import { browser } from 'wxt/browser';
  import { MAX_VIDEO_BYTES } from '@/shared/media';
  import { on, request, type XSync } from '@/shared/messages';
  import { getSettings, setSettings, watchSettings } from '@/shared/settings';
  import type { Settings } from '@/shared/types';
  import Button from '@/shell/Button.svelte';
  import Section from '@/shell/Section.svelte';
  import { X_ACCESS } from './post';
  import { syncStatus } from './status';

  let clipBookmarks = $state(false);
  let clipVideos = $state(false);
  let sync = $state<XSync>({ state: 'idle', read: 0, saved: 0, failed: 0 });

  const status = $derived(syncStatus(sync));

  async function applySettings({ clipXBookmarks, clipXVideos }: Settings) {
    clipVideos = clipXVideos;
    clipBookmarks = clipXBookmarks && (await browser.permissions.contains(X_ACCESS));
  }

  onMount(() => {
    void getSettings().then(applySettings);
    void request('x/sync/status', { to: 'background' }).then((s) => s && (sync = s));
    const offSettings = watchSettings((s) => void applySettings(s));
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
  <p class="mt-3 max-w-[52ch]">Each picture or video in the post becomes a clip, and a post without one becomes a card with its text.</p>
  {#if clipBookmarks}
    <label class="mt-4 flex items-center gap-2.5 text-ink">
      <input type="checkbox" checked={clipVideos} onchange={(e) => setSettings({ clipXVideos: e.currentTarget.checked })} class="accent-ink" />
      Save videos
    </label>
    <p class="mt-3 max-w-[52ch]">Videos up to {MAX_VIDEO_BYTES / 1024 / 1024} MB are saved whole, from bookmarks and syncs alike. Larger ones are saved as a still.</p>
  {/if}
  <p class="mt-3 max-w-[52ch] text-[13px] text-faint">Ponds will ask to read x.com. Reload any X tabs you have open.</p>
</Section>

<Section title="Experimental">
  <div class="flex flex-wrap items-center gap-3">
    {#if sync.state === 'running'}
      <Button size="sm" onclick={() => request('x/sync/stop', { to: 'background' })}>Stop</Button>
    {:else}
      <Button size="sm" onclick={startSync}>Sync X bookmarks</Button>
    {/if}
    {#if sync.state !== 'idle'}<span role="status" class={status.tone === 'danger' ? 'text-danger' : 'text-ink'}>{status.title}. {status.detail}</span>{/if}
  </div>
  <p class="mt-3 max-w-[52ch]">Clips everything in your X bookmarks. A tab opens and scrolls through them, and pauses whenever you leave it. Posts already in your library are skipped.</p>
</Section>
