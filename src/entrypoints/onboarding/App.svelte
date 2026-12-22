<script lang="ts">
  import { onMount } from 'svelte';
  import { request } from '@/shared/messages';
  import Button from '@/shell/Button.svelte';
  import ProgressBar from '@/shell/ProgressBar.svelte';
  import Section from '@/shell/Section.svelte';
  import ShortcutKeys from '@/shell/ShortcutKeys.svelte';
  import Wordmark from '@/shell/Wordmark.svelte';
  import { openBrowserPage, openShortcutSettings, watchShortcut } from '@/shell/browser';
  import { formatBytes, type FormattedShortcut } from '@/shell/format';
  import { createModel } from '@/shell/model.svelte';
  import { createVaultStatus } from '@/vault/status.svelte';
  import VaultPanel from '@/vault/VaultPanel.svelte';
  import Demo from './Demo.svelte';

  let shortcut = $state<FormattedShortcut | null | undefined>(undefined);
  let gpu = $state<'checking' | 'ok' | 'missing'>('checking');

  const vault = createVaultStatus();
  /** A folder is chosen (even if it needs attention): clips have somewhere to go. */
  const hasFolder = $derived(!!vault.status && vault.status.state !== 'none');
  const model = createModel();
  const modelState = $derived(model.status?.state);
  const progress = $derived(model.status?.progress);

  onMount(() => {
    void (async () => {
      let adapter: GPUAdapter | null = null;
      try {
        adapter = (await navigator.gpu?.requestAdapter()) ?? null;
      } catch {
        adapter = null;
      }
      gpu = adapter ? 'ok' : 'missing';
      if (adapter) await model.load();
    })();
    return watchShortcut((s) => (shortcut = s));
  });

  const keysText = $derived(shortcut?.text ?? 'the shortcut');

  function openLibrary() {
    void request('library/open', { to: 'background' });
  }
</script>

<main class="mx-auto max-w-[1040px] px-6 pb-24 md:px-10">
  <header class="flex h-16 items-center justify-between gap-6">
    <Wordmark size={17} />
    {#if gpu !== 'missing' && (modelState === 'downloading' || modelState === 'loading')}
      <a href="#model" class="flex w-[220px] flex-col gap-1.5 text-[12px] text-muted hover:text-ink">
        <span class="flex justify-between tabular-nums">
          <span>Setting up search</span>
          {#if model.summary.percent !== null}<span>{model.summary.percent}%</span>{/if}
        </span>
        <ProgressBar value={modelState === 'loading' ? 100 : model.summary.percent} label="Setting up search" thickness={1} />
      </a>
    {:else if gpu !== 'missing' && modelState === 'ready'}
      <span class="text-[12px] text-muted">Search ready</span>
    {/if}
  </header>

  <div class="pt-10 pb-12 md:pt-16">
    <h1 class="max-w-[16ch] text-[40px] leading-[1.08] font-semibold tracking-[-0.025em] text-ink md:text-[52px]">
      Clip anything you see on the web.
    </h1>
    <p class="mt-5 max-w-[56ch] text-[16px] leading-[1.55] text-muted">
      Press {#if shortcut}<ShortcutKeys {shortcut} size="sm" />{:else}{keysText}{/if} on any page, drag over an area
      and press Enter. Find it later by what it shows or what it’s about.
    </p>
  </div>

  <Section title="Library folder" id="folder">
    <VaultPanel {vault} />
  </Section>

  <Demo {shortcut} />

  <div class="mt-16">
    <Section title="Search" id="model">
      {#if gpu === 'missing'}
        <div class="max-w-[60ch]">
          <p class="text-ink">This browser can’t search by meaning.</p>
          <p class="mt-1.5">
            Clips still save, and search by words still works. To turn it on, update your browser, then open chrome://gpu
            and check that WebGPU says “Hardware accelerated”. Older graphics drivers can block it.
          </p>
          <div class="mt-3">
            <Button size="sm" onclick={() => openBrowserPage('chrome://gpu')}>Open chrome://gpu</Button>
          </div>
        </div>
      {:else}
        <p class="max-w-[60ch]">
          Search runs on your computer after a one-time download of up to 900 MB. Ponds never uploads your clips.
        </p>

        <div class="mt-5 max-w-[560px]" aria-live="polite">
          {#if modelState === 'ready'}
            <p class="text-ink">Ready. Search works offline.</p>
          {:else if modelState === 'error'}
            <p class="text-ink">Search couldn’t be set up.</p>
            <div class="mt-3"><Button size="sm" onclick={() => model.load()}>Retry</Button></div>
          {:else if modelState === 'unsupported'}
            <p class="text-ink">This browser can’t search by meaning. Clips still save.</p>
          {:else}
            <ProgressBar value={modelState === 'loading' ? 100 : model.summary.percent} label="Setting up search" />
            <div class="mt-2 flex items-baseline justify-between gap-4 text-[13px] tabular-nums">
              <span class="text-ink">
                {#if modelState === 'loading'}
                  Almost ready
                {:else if progress && progress.total > 0}
                  {formatBytes(progress.loaded)} of {formatBytes(progress.total)}
                {:else}
                  Starting download
                {/if}
              </span>
              {#if modelState === 'downloading' && model.summary.percent !== null}
                <span class="text-muted">{model.summary.percent}%</span>
              {/if}
            </div>
            <p class="mt-3 text-[13px] text-faint">
              You can close this tab. The download keeps going.
            </p>
          {/if}
        </div>
      {/if}
    </Section>

    <Section title="Shortcut">
      <div class="flex flex-wrap items-center gap-3">
        <ShortcutKeys {shortcut} size="md" unset="No shortcut set" />
        <Button size="sm" onclick={openShortcutSettings}>Change shortcut</Button>
      </div>
      <p class="mt-3 max-w-[60ch]">
        The Ponds button in your toolbar can also clip everything on screen or open your library.
      </p>
    </Section>

    <Section title="Start">
      {#if hasFolder}
        <p class="max-w-[60ch] text-ink">Press {keysText} on any page, drag over an area and press Enter.</p>
        <div class="mt-4">
          <Button variant="primary" size="lg" onclick={openLibrary}>Open your library</Button>
        </div>
      {:else}
        <p class="max-w-[60ch] text-ink">Ponds needs a folder for your library first.</p>
        <div class="mt-4">
          <a href="#folder" class="text-ink underline underline-offset-2">Choose a folder</a>
        </div>
      {/if}
    </Section>
  </div>
</main>
