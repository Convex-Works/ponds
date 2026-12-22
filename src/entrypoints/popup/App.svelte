<script lang="ts">
  import { browser } from 'wxt/browser';
  import { getVaultConfig } from '@/shared/db';
  import { request } from '@/shared/messages';
  import { openExtensionPage } from '@/shared/open-page';
  import Button from '@/shell/Button.svelte';
  import Icon from '@/shell/Icon.svelte';
  import ShortcutKeys from '@/shell/ShortcutKeys.svelte';
  import Wordmark from '@/shell/Wordmark.svelte';
  import { getSelectionShortcut } from '@/shell/browser';
  import { canCaptureUrl, displayUrl, type FormattedShortcut } from '@/shell/format';

  interface ActiveTab {
    id: number;
    url: string;
    title: string;
    favicon?: string;
  }

  /** `undefined` until read. Without a vault there is nowhere to clip to. */
  let hasVault = $state<boolean | undefined>(undefined);
  let tab = $state<ActiveTab | null>(null);
  let shortcut = $state<FormattedShortcut | null | undefined>(undefined);
  let error = $state('');
  let busy = $state(false);

  const capturable = $derived(tab && canCaptureUrl(tab.url));

  async function init() {
    void getSelectionShortcut().then((s) => (shortcut = s));
    hasVault = !!(await getVaultConfig().catch(() => undefined));
    if (!hasVault) return;
    const [active] = await browser.tabs.query({ active: true, currentWindow: true });
    if (active?.id !== undefined) {
      tab = { id: active.id, url: active.url ?? '', title: active.title ?? '', favicon: active.favIconUrl };
    }
  }
  void init();

  async function capture(mode: 'page' | 'select') {
    if (!tab || busy) return;
    busy = true;
    try {
      if (mode === 'page') {
        const [injection] = await browser.scripting.executeScript({ target: { tabId: tab.id }, files: ['/content-scripts/page.js'] });
        if (injection?.result === 'recording') {
          busy = false;
          error = 'Finish recording before clipping the visible page.';
          return;
        }
      } else {
        await request('capture/start', { to: 'background', tabId: tab.id });
      }
      window.close();
    } catch {
      busy = false;
      error = 'Ponds couldn’t open on this page. Try again.';
    }
  }

  async function openLibrary() {
    try {
      await request('library/open', { to: 'background' });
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

  {#if hasVault === false}
    <section class="p-4">
      <p class="font-medium text-ink">Choose a folder to start clipping</p>
      <Button variant="primary" size="lg" block class="mt-3" onclick={openOnboarding}>Choose a folder</Button>
    </section>
  {:else}
    <section class="px-4 pt-4 pb-3" aria-busy={!tab}>
      {#if tab}
        <div class="flex items-start gap-2.5">
          {#if tab.favicon}
            <img src={tab.favicon} alt="" class="mt-[2px] size-4 shrink-0" />
          {:else}
            <span class="mt-[2px] size-4 shrink-0 rounded-[2px] bg-surface"></span>
          {/if}
          <div class="min-w-0">
            <h1 class="line-clamp-2 text-[14px] leading-[1.35] font-medium text-ink" title={tab.title}>
              {tab.title || displayUrl(tab.url)}
            </h1>
            {#if tab.title}
              <p class="mt-0.5 truncate text-[12px] text-muted" title={tab.url}>{displayUrl(tab.url, 40)}</p>
            {/if}
          </div>
        </div>
      {:else}
        <div class="flex items-center gap-2.5">
          <span class="size-4 rounded-[2px] bg-surface"></span>
          <span class="h-3.5 w-48 bg-surface"></span>
        </div>
      {/if}

      {#if tab && !capturable}
        <div class="mt-4 border-t border-rule pt-3">
          <p class="font-medium text-ink">Ponds can’t clip this page</p>
          <p class="mt-1 text-[12px] leading-[1.45] text-muted">
            Extensions can’t run on browser pages, extension stores or PDFs.
          </p>
        </div>
      {/if}
    </section>

    {#if tab && capturable}
      <div class="border-t border-rule px-2 py-1.5">
        <button
          type="button"
          class="flex h-10 w-full items-center gap-2.5 rounded-card px-2 text-left text-ink motion-safe:transition-colors hover:bg-surface"
          disabled={busy}
          onclick={() => capture('select')}
        >
          <Icon name="select" />
          <span class="flex-1">Select on page</span>
          <ShortcutKeys {shortcut} size="sm" unset="" />
        </button>
        <button
          type="button"
          class="flex h-10 w-full items-center gap-2.5 rounded-card px-2 text-left text-ink motion-safe:transition-colors hover:bg-surface"
          disabled={busy}
          onclick={() => capture('page')}
        >
          <Icon name="page" />
          Clip visible page
        </button>
        {#if error}<p class="px-2 py-1 text-[12px] text-danger" role="alert">{error}</p>{/if}
      </div>
    {:else if tab}
      <footer class="border-t border-rule p-4">
        <Button variant="secondary" size="lg" block onclick={() => openLibrary()}>Open library</Button>
      </footer>
    {/if}
  {/if}
</main>
