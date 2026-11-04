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
          <span>{modelState === 'loading' ? 'Preparing search' : 'Downloading search'}</span>
          {#if model.summary.percent !== null}<span>{model.summary.percent}%</span>{/if}
        </span>
        <ProgressBar value={modelState === 'loading' ? 100 : model.summary.percent} label="Search model download" thickness={1} />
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
      Press {#if shortcut}<ShortcutKeys {shortcut} size="sm" />{:else}{keysText}{/if} on any page, point at the part you
      want and press Enter. Ponds keeps a screenshot of it, and later
      finds it again by what it shows or what it’s about.
    </p>
  </div>

  <Section title="Library folder" id="folder">
    <VaultPanel {vault} />
  </Section>

  <Demo {shortcut} />

  <div class="mt-16">
    <Section title="Search model" id="model">
      {#if gpu === 'missing'}
        <div class="max-w-[60ch]">
          <p class="text-ink">Ponds needs WebGPU to search, and this browser isn’t offering it.</p>
          <p class="mt-1.5">
            Clips still save, but search won’t work until WebGPU does. Update Chrome, then open chrome://gpu and look for
            “WebGPU: Hardware accelerated”. Some older graphics drivers turn it off.
          </p>
          <div class="mt-3">
            <Button size="sm" onclick={() => openBrowserPage('chrome://gpu')}>Open chrome://gpu</Button>
          </div>
        </div>
      {:else}
        <p class="max-w-[60ch]">
          Search runs on this device. It needs a one-time download of several hundred megabytes, which stays here: nothing
          you clip leaves your computer.
        </p>

        <div class="mt-5 max-w-[560px]" aria-live="polite">
          {#if modelState === 'ready'}
            <p class="text-ink">Ready. Search works offline from now on.</p>
          {:else if modelState === 'error'}
            <p class="text-ink">The download stopped.</p>
            {#if model.status?.error}<p class="mt-1 text-[13px] text-faint">{model.status.error}</p>{/if}
            <div class="mt-3"><Button size="sm" onclick={() => model.load()}>Retry</Button></div>
          {:else if modelState === 'unsupported'}
            <p class="text-ink">This browser can’t run the search model (WebGPU is missing). Clips still save.</p>
          {:else}
            <ProgressBar value={modelState === 'loading' ? 100 : model.summary.percent} label="Search model download" />
            <div class="mt-2 flex items-baseline justify-between gap-4 text-[13px] tabular-nums">
              <span class="text-ink">
                {#if modelState === 'loading'}
                  Downloaded. Preparing it on your graphics card.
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
              You can close this tab. The download carries on, and the library shows how far it’s got.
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
        The Ponds button in the toolbar does the rest: select on the page, clip the whole page with an optional note, or
        open your library.
      </p>
    </Section>

    <Section title="Start">
      {#if hasFolder}
        <p class="max-w-[60ch] text-ink">Try it on any page: press {keysText} and click something.</p>
        <div class="mt-4">
          <Button variant="primary" size="lg" onclick={openLibrary}>Open your library</Button>
        </div>
      {:else}
        <p class="max-w-[60ch] text-ink">Ponds needs a folder for your library first.</p>
        <p class="mt-1.5 max-w-[60ch]">Choose one above, then press {keysText} on any page and click something.</p>
        <div class="mt-4">
          <a href="#folder" class="text-ink underline underline-offset-2">Choose a folder</a>
        </div>
      {/if}
    </Section>
  </div>
</main>
