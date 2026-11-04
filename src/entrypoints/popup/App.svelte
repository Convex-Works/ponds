<script lang="ts">
  import { browser } from 'wxt/browser';
  import { getVaultConfig } from '@/shared/db';
  import { request, type SaveResult } from '@/shared/messages';
  import { openExtensionPage } from '@/shared/open-page';
  import type { PageExtract } from '@/shared/types';
  import Button from '@/shell/Button.svelte';
  import Icon from '@/shell/Icon.svelte';
  import ProgressBar from '@/shell/ProgressBar.svelte';
  import ShortcutKeys from '@/shell/ShortcutKeys.svelte';
  import Wordmark from '@/shell/Wordmark.svelte';
  import { getSelectionShortcut } from '@/shell/browser';
  import { canCaptureUrl, displayUrl, formatPublished, type FormattedShortcut } from '@/shell/format';
  import { createModel } from '@/shell/model.svelte';

  interface ActiveTab {
    id: number;
    url: string;
    title: string;
    favicon?: string;
  }

  type ClipState =
    | { state: 'idle' }
    | { state: 'saving' }
    | { state: 'saved'; id: string }
    | { state: 'error'; message: string };

  /** `undefined` until read. Without a vault there is nowhere to clip to. */
  let hasVault = $state<boolean | undefined>(undefined);
  let tab = $state<ActiveTab | null>(null);
  /** `undefined` while loading or when the background didn't answer; `null` when the page can't be read. */
  let extract = $state<PageExtract | null | undefined>(undefined);
  let extracting = $state(true);
  let shortcut = $state<FormattedShortcut | null | undefined>(undefined);
  let note = $state('');
  let clip = $state<ClipState>({ state: 'idle' });

  const model = createModel();

  const modelLine = $derived(
    model.status?.state === 'loading'
      ? 'Preparing search. Clips save in the meantime.'
      : `Downloading the search model${model.summary.percent === null ? '' : `, ${model.summary.percent}%`}. Clips save in the meantime.`,
  );
  const capturable = $derived(tab !== null && canCaptureUrl(tab.url) && extract !== null);
  const meta = $derived(extract?.meta);
  const title = $derived(meta?.title || tab?.title || '');
  const favicon = $derived(tab?.favicon || meta?.favicon);
  const rows = $derived(
    [
      { label: 'Source', value: tab ? displayUrl(tab.url, 40) : '', title: tab?.url },
      { label: 'Author', value: meta?.author ?? '' },
      { label: 'Published', value: formatPublished(meta?.published) },
      { label: 'Site', value: meta?.site ?? '' },
      { label: 'Description', value: meta?.description ?? '', clamp: true },
    ].filter((row) => row.value),
  );

  async function init() {
    void getSelectionShortcut().then((s) => (shortcut = s));
    hasVault = !!(await getVaultConfig().catch(() => undefined));
    if (!hasVault) {
      extracting = false;
      return;
    }
    const [active] = await browser.tabs.query({ active: true, currentWindow: true });
    if (active?.id === undefined) {
      extracting = false;
      extract = null;
      return;
    }
    tab = { id: active.id, url: active.url ?? '', title: active.title ?? '', favicon: active.favIconUrl };
    if (!canCaptureUrl(tab.url)) {
      extracting = false;
      return;
    }
    try {
      extract = await request('page/extract', { to: 'background', tabId: tab.id });
    } catch {
      extract = undefined; // keep the actions; the page may still be clippable
    }
    extracting = false;
  }
  void init();

  async function selectOnPage() {
    if (!tab) return;
    try {
      await request('capture/start', { to: 'background', tabId: tab.id });
    } finally {
      window.close();
    }
  }

  async function clipPage() {
    if (!tab || clip.state === 'saving') return;
    clip = { state: 'saving' };
    let result: SaveResult | undefined;
    try {
      result = await request('capture/page', { to: 'background', tabId: tab.id, note: note.trim() });
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    if (result?.ok) {
      clip = { state: 'saved', id: result.id };
      note = '';
    } else {
      clip = { state: 'error', message: result?.error || 'The page wasn’t saved.' };
    }
  }

  function onNoteKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void clipPage();
    }
  }

  async function openLibrary(clipId?: string) {
    try {
      await request('library/open', { to: 'background', ...(clipId ? { clipId } : {}) });
    } finally {
      window.close();
    }
  }

  async function openOnboarding() {
    try {
      await openExtensionPage('/onboarding.html');
    } finally {
      window.close();
    }
  }

  function openSettings() {
    void browser.runtime.openOptionsPage();
    window.close();
  }
</script>

<main class="flex w-[360px] flex-col text-[13px]">
  <header class="flex h-11 items-center justify-between border-b border-rule pr-2 pl-4">
    <Wordmark size={14} />
    <div class="flex items-center">
      <Button variant="quiet" size="sm" onclick={() => openLibrary()}>Open library</Button>
      <button
        type="button"
        class="grid size-7 place-items-center rounded-card text-muted hover:text-ink"
        aria-label="Settings"
        title="Settings"
        onclick={openSettings}
      >
        <Icon name="settings" />
      </button>
    </div>
  </header>

  {#if model.status?.state === 'downloading' || model.status?.state === 'loading'}
    <div class="border-b border-rule">
      <ProgressBar value={model.summary.percent} label="Search model" thickness={1} />
      <p class="px-4 py-1.5 text-xxs text-muted">{modelLine}</p>
    </div>
  {:else if model.status?.state === 'unsupported'}
    <p class="border-b border-rule px-4 py-2 text-xxs text-muted">
      Search needs WebGPU, which this browser lacks. Clips still save.
    </p>
  {:else if model.status?.state === 'error'}
    <div class="flex items-center justify-between gap-2 border-b border-rule py-1.5 pr-2 pl-4 text-xxs">
      <span class="text-danger">The search model didn’t load.</span>
      <Button variant="quiet" size="sm" onclick={() => model.load()}>Retry</Button>
    </div>
  {/if}

  {#if hasVault === false}
    <section class="p-4">
      <p class="font-medium text-ink">Choose a folder for your library to start clipping</p>
      <Button variant="primary" size="lg" block class="mt-3" onclick={openOnboarding}>Choose a folder</Button>
    </section>
  {:else}
    <!-- The page as Ponds sees it -->
    <section class="px-4 pt-4 pb-3" aria-busy={extracting}>
      {#if tab}
        <div class="flex items-start gap-2.5">
          {#if favicon}
            <img src={favicon} alt="" class="mt-[2px] size-4 shrink-0" />
          {:else}
            <span class="mt-[2px] size-4 shrink-0 rounded-[2px] bg-surface"></span>
          {/if}
          <h1 class="line-clamp-2 text-[14px] leading-[1.35] font-medium text-ink" title={title}>
            {title || displayUrl(tab.url)}
          </h1>
        </div>
      {:else if extracting}
        <div class="flex items-center gap-2.5">
          <span class="size-4 rounded-[2px] bg-surface"></span>
          <span class="h-3.5 w-48 bg-surface"></span>
        </div>
      {/if}

      {#if !capturable && !extracting}
        <div class="mt-4 border-t border-rule pt-3">
          <p class="font-medium text-ink">Ponds can’t capture this page</p>
          <p class="mt-1 text-[12px] leading-[1.45] text-muted">
            Browser pages, the Chrome Web Store and PDF files are closed to extensions. Any other page works.
          </p>
        </div>
      {:else if extracting}
        <dl class="mt-3.5 grid grid-cols-[76px_1fr] gap-y-2 text-[12px]" aria-label="Reading the page">
          {#each [64, 40, 52, 80] as width, i (i)}
            <dt><span class="block h-2.5 w-12 bg-surface"></span></dt>
            <dd><span class="block h-2.5 bg-surface" style:width="{width}%"></span></dd>
          {/each}
        </dl>
      {:else}
        <dl class="mt-3.5 grid grid-cols-[76px_1fr] gap-x-2 gap-y-1.5 text-[12px] leading-[1.45]">
          {#each rows as row (row.label)}
            <dt class="text-faint">{row.label}</dt>
            <dd class={['min-w-0 text-muted', row.clamp ? 'line-clamp-3' : 'truncate']} title={row.title ?? row.value}>
              {row.value}
            </dd>
          {/each}
        </dl>
      {/if}
    </section>

    {#if tab && capturable}
      <div class="border-t border-rule px-2 py-1.5">
        <button
          type="button"
          class="flex h-9 w-full items-center gap-2.5 rounded-card px-2 text-left text-ink hover:bg-surface"
          onclick={selectOnPage}
        >
          <Icon name="select" />
          <span class="flex-1">Select on page</span>
          <ShortcutKeys {shortcut} size="sm" unset="" />
        </button>
      </div>

      <footer class="border-t border-rule p-4">
        {#if clip.state === 'saved'}
          <div class="flex h-10 items-center justify-between gap-3">
            <span class="flex items-center gap-1.5 font-medium text-ink"><Icon name="check" /> Saved to Ponds</span>
            <Button variant="secondary" onclick={() => clip.state === 'saved' && openLibrary(clip.id)}
              >Open in library</Button
            >
          </div>
        {:else}
          <label class="sr-only" for="note">Note</label>
          <textarea
            id="note"
            bind:value={note}
            onkeydown={onNoteKeydown}
            rows="2"
            placeholder="Add a note (optional)"
            disabled={clip.state === 'saving'}
            class="block w-full resize-none rounded-card border border-rule bg-canvas px-2.5 py-2 text-[13px] leading-[1.4] text-ink placeholder:text-faint focus:border-ink focus:outline-none"
            {@attach (node) => node.focus()}
          ></textarea>
          {#if clip.state === 'error'}
            <p class="mt-2 text-[12px] text-danger" role="alert">{clip.message}</p>
          {/if}
          <Button variant="primary" size="lg" block class="mt-2.5" disabled={clip.state === 'saving'} onclick={clipPage}>
            {clip.state === 'saving' ? 'Saving…' : clip.state === 'error' ? 'Try again' : 'Clip page'}
          </Button>
        {/if}
      </footer>
    {:else if !extracting}
      <footer class="border-t border-rule p-4">
        <Button variant="secondary" size="lg" block onclick={() => openLibrary()}>Open library</Button>
      </footer>
    {/if}
  {/if}
</main>
