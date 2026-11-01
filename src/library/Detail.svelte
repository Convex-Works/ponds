<script lang="ts">
  import { HOME_HASH } from './hash';
  import { getImages, getItem } from '../shared/db';
  import { faviconUrl } from '../shared/favicon';
  import type { Item } from '../shared/types';
  import { exactTime, fileSummary, formatPublished, itemLabel, kindLabel, relativeTime } from './format';
  import { formatName } from './upload';
  import Grid from './Grid.svelte';
  import { isPlain, isTyping } from './keys';
  import { library } from './library.svelte';
  import NoteField from './NoteField.svelte';
  import { route } from './route.svelte';
  import Stage from './Stage.svelte';

  let { id }: { id: string } = $props();

  // Before the whole library has loaded (opened straight from a link), read
  // just this item so it shows at once.
  let early = $state<{ id: string; item: Item | undefined } | null>(null);
  $effect(() => {
    if (library.loaded) return;
    const wanted = id;
    getItem(wanted).then(
      (item) => {
        if (wanted === id) early = { id: wanted, item };
      },
      () => {},
    );
  });
  const item = $derived(library.loaded ? library.byId.get(id) : early?.id === id ? early.item : undefined);
  const known = $derived(library.loaded || early?.id === id);

  let zoomed = $state(false);
  let stage = $state<ReturnType<typeof Stage>>();
  let confirming = $state(false);
  let deleting = $state(false);
  let deleteFailed = $state(false);
  let now = $state(Date.now());

  // Reset per item.
  $effect.pre(() => {
    void id;
    zoomed = false;
    confirming = false;
    deleteFailed = false;
    now = Date.now();
  });

  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(timer);
  });

  const upload = $derived(item?.kind === 'upload' ? item.file : undefined);
  /** The untouched original of an uploaded or saved image (kept as the item's viewport image). */
  const original = $derived(item?.file ?? item?.image);

  /** Opens the untouched original of an uploaded image in a new tab. */
  async function openOriginal(id: string) {
    const images = await getImages(id);
    if (!images) return;
    const url = URL.createObjectURL(images.viewport);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  const similar = $derived(library.loaded && item ? library.similar(item.id) : null);
  const modelOff = $derived(library.model?.state === 'unsupported');

  function onWindowKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || isTyping(event) || !isPlain(event)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (confirming) confirming = false;
      else route.close();
    } else if ((event.key === 'z' || event.key === 'Z') && item?.crop) {
      event.preventDefault();
      void stage?.toggle();
    }
  }

  async function confirmDelete() {
    if (!item || deleting) return;
    deleting = true;
    deleteFailed = false;
    try {
      await library.remove(item.id);
      route.close();
    } catch (error) {
      console.error('[ponds] delete failed', error);
      deleteFailed = true;
    } finally {
      deleting = false;
    }
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

{#if !known}
  <!-- Reading the item; nothing to show for these few milliseconds. -->
{:else if !item}
  <div class="px-4 py-24 sm:px-8">
    <p class="text-base text-ink">This clip isn’t in your library.</p>
    <p class="mt-1 text-sm text-muted">It may have been deleted.</p>
    <a href={HOME_HASH} class="mt-6 inline-block text-sm text-ink underline underline-offset-4">Back to the library</a>
  </div>
{:else}
  <article class="px-4 pt-6 sm:px-8" aria-label={itemLabel(item)}>
    <div class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-12 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <section aria-label="Clip">
        {#key item.id}
          <Stage {item} bind:zoomed bind:this={stage} />
        {/key}
        <div class="mt-3 flex h-6 items-center text-xs text-muted">
          {#if item.crop}
            <button type="button" class="ctl" onclick={() => stage?.toggle()} aria-pressed={zoomed}>
              {zoomed ? 'Zoom in' : 'Zoom out'}
              <kbd class="key">Z</kbd>
            </button>
          {:else if original}
            <span class="text-faint">{fileSummary(item.screenshot.width, item.screenshot.height, original.size, formatName(original.type))}</span>
          {:else}
            <span class="text-faint">The whole visible page</span>
          {/if}
        </div>
      </section>

      <aside class="flex flex-col gap-6 lg:pt-1" aria-label="About this clip">
        <div class="flex justify-end">
          <button type="button" class="ctl text-xs text-muted" onclick={() => route.close()}>
            Close <kbd class="key">Esc</kbd>
          </button>
        </div>

        <NoteField note={item.note} onsave={(note) => library.saveNote(item.id, note)} />

        {#if upload}
          <p class="text-sm leading-snug break-all text-ink">{upload.fileName}</p>
        {:else}
          <div class="flex flex-col gap-2">
            <a
              href={item.page.url}
              target="_blank"
              rel="noopener noreferrer"
              class="text-sm leading-snug text-ink underline-offset-4 hover:underline">{item.page.title || item.page.url}</a
            >
            <span class="flex min-w-0 items-center gap-2 text-xs text-muted">
              {#if item.page.url}
                <img
                  src={faviconUrl(item.page.url)}
                  alt=""
                  width="14"
                  height="14"
                  referrerpolicy="no-referrer"
                  class="h-3.5 w-3.5 shrink-0 rounded-[2px]"
                  onerror={(e) => ((e.currentTarget as HTMLImageElement).style.display = 'none')}
                />
              {/if}
              <span class="truncate">{item.page.domain}</span>
            </span>
          </div>
        {/if}

        <dl class="meta border-t border-rule text-xs">
          <div>
            <dt>{upload ? 'Added' : 'Clipped'}</dt>
            <dd><time datetime={new Date(item.createdAt).toISOString()} title={exactTime(item.createdAt)}>{relativeTime(item.createdAt, now)}</time></dd>
          </div>
          <div>
            <dt>Kind</dt>
            <dd>{kindLabel(item.kind)}</dd>
          </div>
          {#if item.page.site && item.page.site !== item.page.domain && item.page.site !== item.page.author}
            <div>
              <dt>Site</dt>
              <dd>{item.page.site}</dd>
            </div>
          {/if}
          {#if item.page.author}
            <div>
              <dt>Author</dt>
              <dd>{item.page.author}</dd>
            </div>
          {/if}
          {#if item.page.published}
            <div>
              <dt>Published</dt>
              <dd>{formatPublished(item.page.published)}</dd>
            </div>
          {/if}
        </dl>

        <div class="flex flex-wrap items-center gap-2">
          {#if confirming}
            <p class="w-full text-xs text-ink" role="alert">Delete this clip? This can’t be undone.</p>
            <button type="button" class="btn btn-danger" onclick={confirmDelete} disabled={deleting}>
              {deleting ? 'Deleting…' : 'Delete'}
            </button>
            <button type="button" class="btn" onclick={() => (confirming = false)} disabled={deleting}>Cancel</button>
          {:else}
            {#if upload}
              <button type="button" class="btn btn-primary" onclick={() => openOriginal(item.id)}>Open original</button>
            {:else}
              <a href={item.page.url} target="_blank" rel="noopener noreferrer" class="btn btn-primary">Open source</a>
              {#if original}
                <button type="button" class="btn" onclick={() => openOriginal(item.id)}>Open image</button>
              {/if}
            {/if}
            <button type="button" class="btn" onclick={() => (confirming = true)}>Delete</button>
          {/if}
          {#if deleteFailed}
            <p class="w-full text-xs text-danger" role="alert">The clip wasn’t deleted. Try again.</p>
          {/if}
        </div>
      </aside>
    </div>

    <section class="mt-16 border-t border-rule pt-5 pb-16" aria-labelledby="similar-heading">
      <h2 id="similar-heading" class="mb-5 text-sm text-ink">Similar</h2>
      {#if modelOff}
        <p class="text-sm text-muted">Similar items need WebGPU, which this browser doesn’t have.</p>
      {:else if similar === null}
        {#if item.embedding.state === 'failed'}
          <p class="text-sm text-muted">This clip couldn’t be indexed, so there’s nothing to compare it with.</p>
        {:else}
          <p class="text-sm text-muted" role="status">Finding similar items…</p>
        {/if}
      {:else if similar.length === 0}
        <p class="text-sm text-muted">Nothing similar yet. It fills in as you clip more.</p>
      {:else}
        {#key item.id}
          <Grid items={similar} label="Similar clips" />
        {/key}
      {/if}
    </section>
  </article>
{/if}

<style>
  .meta > div {
    display: grid;
    grid-template-columns: 6rem minmax(0, 1fr);
    gap: 1rem;
    padding: 0.5rem 0;
    border-bottom: 1px solid var(--color-rule);
  }
  .meta dt {
    color: var(--color-muted);
  }
  .meta dd {
    color: var(--color-ink);
    overflow-wrap: anywhere;
  }
  .ctl {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--color-muted);
  }
  .ctl:hover {
    color: var(--color-ink);
  }
  .key {
    font-family: inherit;
    font-size: var(--text-xxs);
    line-height: 1rem;
    padding: 0 0.3rem;
    border: 1px solid var(--color-rule);
    border-radius: var(--radius-card);
    color: var(--color-faint);
  }
  .btn {
    display: inline-flex;
    align-items: center;
    height: 2rem;
    padding: 0 0.875rem;
    font-size: 0.8125rem;
    border: 1px solid var(--color-rule);
    border-radius: var(--radius-card);
    color: var(--color-ink);
    background: var(--color-canvas);
  }
  .btn:hover:not(:disabled) {
    border-color: var(--color-ink);
  }
  .btn:disabled {
    opacity: 0.5;
  }
  .btn-primary {
    background: var(--color-accent);
    border-color: var(--color-accent);
    color: var(--color-accent-ink);
  }
  .btn-danger {
    background: var(--color-danger);
    border-color: var(--color-danger);
    color: #fff;
  }
</style>
