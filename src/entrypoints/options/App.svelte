<script lang="ts">
  import { onMount } from 'svelte';
  import { browser } from 'wxt/browser';
  import { getSettings, setSettings, watchSettings } from '@/shared/settings';
  import { DEFAULT_SETTINGS } from '@/shared/types';
  import Button from '@/shell/Button.svelte';
  import ProgressBar from '@/shell/ProgressBar.svelte';
  import Section from '@/shell/Section.svelte';
  import ShortcutKeys from '@/shell/ShortcutKeys.svelte';
  import Wordmark from '@/shell/Wordmark.svelte';
  import { REPO_URL, openShortcutSettings, watchShortcut } from '@/shell/browser';
  import { formatBytes, type FormattedShortcut } from '@/shell/format';
  import { createModel } from '@/shell/model.svelte';
  import { createVaultStatus } from '@/vault/status.svelte';
  import VaultPanel from '@/vault/VaultPanel.svelte';
  import XSettings from '@/x/XSettings.svelte';

  const PADDING_MAX = 96;

  let padding = $state(DEFAULT_SETTINGS.cropPadding);
  let shortcut = $state<FormattedShortcut | null | undefined>(undefined);
  let usage = $state<number | null>(null);

  const vault = createVaultStatus();
  const model = createModel();
  const modelState = $derived(model.status?.state);
  const version = browser.runtime.getManifest().version;

  async function measureStorage() {
    try {
      const estimate = await navigator.storage.estimate();
      usage = estimate.usage ?? null;
    } catch {
      usage = null;
    }
  }

  onMount(() => {
    void getSettings().then((s) => (padding = s.cropPadding));
    const offSettings = watchSettings((s) => (padding = s.cropPadding));
    const offShortcut = watchShortcut((s) => (shortcut = s));
    return () => {
      offSettings();
      offShortcut();
    };
  });

  // Storage grows as the model downloads; measure again when its state changes.
  $effect(() => {
    void modelState;
    void measureStorage();
  });

  function savePadding() {
    void setSettings({ cropPadding: padding });
  }
</script>

<main class="mx-auto max-w-[880px] px-6 pb-24 md:px-10">
  <header class="flex h-16 items-center justify-between">
    <Wordmark size={17} />
  </header>

  <h1 class="pt-8 pb-10 text-[32px] leading-[1.1] font-semibold tracking-[-0.02em] text-ink">Settings</h1>

  <Section title="Library folder">
    <VaultPanel {vault} />
  </Section>

  <Section title="Crop padding">
    <p class="max-w-[52ch]">Space kept around what you select, so a clip doesn’t end tight against its edges.</p>

    <div class="mt-5 flex max-w-[440px] items-center gap-4">
      <label for="padding" class="sr-only">Crop padding in pixels</label>
      <input
        id="padding"
        type="range"
        min="0"
        max={PADDING_MAX}
        step="4"
        bind:value={padding}
        onchange={savePadding}
        class="h-4 flex-1 accent-ink"
      />
      <output for="padding" class="w-14 text-right text-ink tabular-nums">{padding} px</output>
    </div>

    <figure class="mt-5 max-w-[440px]">
      <div class="preview relative grid h-[290px] place-items-center overflow-hidden bg-surface" aria-hidden="true">
        <div class="relative">
          <div
            class="crop absolute border border-dashed border-ink transition-[inset] duration-150 ease-out"
            style:inset="-{padding}px"
          ></div>
          <div class="relative flex h-[72px] w-[168px] flex-col justify-center gap-2 border border-ink bg-canvas px-4">
            <span class="h-2 w-[70%] bg-rule"></span>
            <span class="h-2 w-[45%] bg-rule"></span>
          </div>
        </div>
      </div>
      <figcaption class="mt-2.5 flex gap-5 text-[12px] text-muted">
        <span class="flex items-center gap-1.5"><span class="size-2.5 border border-ink"></span>Your selection</span>
        <span class="flex items-center gap-1.5"><span class="size-2.5 border border-dashed border-ink"></span>What’s saved</span>
      </figcaption>
    </figure>
  </Section>

  <Section title="Shortcut">
    <div class="flex flex-wrap items-center gap-3">
      <ShortcutKeys {shortcut} unset="No shortcut set" />
      <Button size="sm" onclick={openShortcutSettings}>Change</Button>
    </div>
    <p class="mt-3 max-w-[52ch]">Starts selecting on the page you’re on. Chrome keeps extension shortcuts in its own settings.</p>
  </Section>

  <XSettings />

  <Section title="Search model">
    <dl class="grid max-w-[440px] grid-cols-[110px_1fr] gap-y-2.5">
      <dt>Status</dt>
      <dd class="text-ink">
        {#if modelState === 'error'}
          <span class="flex items-center gap-3">
            Couldn’t load
            <Button size="sm" onclick={() => model.load()}>Retry</Button>
          </span>
          {#if model.status?.error}<span class="mt-1 block text-[13px] text-faint">{model.status.error}</span>{/if}
        {:else if modelState === 'idle'}
          <span class="flex items-center gap-3">
            Not downloaded
            <Button size="sm" onclick={() => model.load()}>Download</Button>
          </span>
        {:else if modelState === 'unsupported'}
          Unavailable: this browser has no WebGPU
        {:else}
          {model.summary.label}
          {#if modelState === 'downloading'}
            <span class="mt-2 block"><ProgressBar value={model.summary.percent} label="Search model download" /></span>
          {/if}
        {/if}
      </dd>
      <dt>Storage used</dt>
      <dd class="text-ink tabular-nums">{usage === null ? '…' : formatBytes(usage)}</dd>
    </dl>
    <p class="mt-3 max-w-[52ch] text-[13px] text-faint">
      The browser keeps the model and caches Ponds can rebuild from your library folder.
    </p>
  </Section>

  <Section title="About">
    <p class="text-ink">Ponds {version}</p>
    <p class="mt-1">
      Open source · MIT. <a href={REPO_URL} target="_blank" rel="noreferrer" class="text-ink underline underline-offset-2"
        >Source on GitHub</a
      >
    </p>
    <p class="mt-1">
      Ponds sends no clips to a server. If your library folder is synced, its provider handles syncing. No telemetry.
    </p>
  </Section>
</main>
