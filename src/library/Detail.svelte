<script lang="ts">
  import { HOME_HASH } from './hash';
  import { baseName } from '../shared/clip';
  import { getClip } from '../shared/db';
  import { faviconUrl } from '../shared/favicon';
  import { formatName, imageTypeOf } from '../shared/image';
  import type { Clip } from '../shared/types';
  import { TRASH_DAYS } from '../vault/format';
  import { clipLabel, exactTime, fileSummary, folderOf, formatPublished, kindLabel, relativeTime } from './format';
  import Grid from './Grid.svelte';
  import { originalFile } from './images';
  import { isPlain, isTyping } from './keys';
  import { library } from './library.svelte';
  import NoteField from './NoteField.svelte';
  import { route } from './route.svelte';
  import Stage from './Stage.svelte';

  let { id }: { id: string } = $props();

  // Before the whole library has loaded (opened straight from a link), read
  // just this clip so it shows at once.
  let early = $state<{ id: string; clip: Clip | undefined } | null>(null);
  $effect(() => {
    if (library.loaded) return;
    const wanted = id;
    getClip(wanted).then(
      (clip) => {
        if (wanted === id) early = { id: wanted, clip };
      },
      () => {},
    );
  });
  const clip = $derived(library.loaded ? library.byId.get(id) : early?.id === id ? early.clip : undefined);
  const known = $derived(library.loaded || early?.id === id);

  let zoomed = $state(false);
  let stage = $state<ReturnType<typeof Stage>>();
  let confirming = $state(false);
  let deleting = $state(false);
  let deleteFailed = $state(false);
  let openFailed = $state(false);
  let now = $state(Date.now());

  // Reset per clip.
  $effect.pre(() => {
    void id;
    zoomed = false;
    confirming = false;
    deleteFailed = false;
    openFailed = false;
    now = Date.now();
  });

  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(timer);
  });

  const isFile = $derived(clip?.kind === 'file');
  const folder = $derived(clip ? folderOf(clip.image.path) : '');
  const source = $derived(clip?.source);

  /** Opens the clip's image file, untouched, in a new tab. */
  async function openOriginal(clip: Clip) {
    openFailed = false;
    const blob = await originalFile(clip);
    if (!blob) {
      openFailed = true;
      return;
    }
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  const similar = $derived(library.loaded && clip ? library.similar(clip.id) : null);
  const modelOff = $derived(library.model?.state === 'unsupported');

  function onWindowKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || isTyping(event) || !isPlain(event)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (confirming) confirming = false;
      else route.close();
    } else if ((event.key === 'z' || event.key === 'Z') && clip?.capture) {
      event.preventDefault();
      void stage?.toggle();
    }
  }

  async function confirmDelete() {
    if (!clip || deleting) return;
    deleting = true;
    deleteFailed = false;
    try {
      await library.remove(clip.id);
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
  <!-- Reading the clip; nothing to show for these few milliseconds. -->
{:else if !clip}
  <div class="px-4 py-24 sm:px-8">
    <p class="text-base text-ink">This clip isn’t in your library.</p>
    <p class="mt-1 text-sm text-muted">It may have been deleted, or its image file moved out of the folder.</p>
    <a href={HOME_HASH} class="mt-6 inline-block text-sm text-ink underline underline-offset-4">Back to the library</a>
  </div>
{:else}
  <article class="px-4 pt-6 sm:px-8" aria-label={clipLabel(clip)}>
    <div class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-12 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <section aria-label="Clip">
        {#key `${clip.id}:${clip.image.sha256}`}
          <Stage {clip} bind:zoomed bind:this={stage} />
        {/key}
        <div class="mt-3 flex h-6 items-center text-xs text-muted">
          {#if clip.capture}
            <button type="button" class="ctl" onclick={() => stage?.toggle()} aria-pressed={zoomed}>
              {zoomed ? 'Zoom in' : 'Zoom out'}
              <kbd class="key">Z</kbd>
            </button>
          {:else if clip.kind === 'page'}
            <span class="text-faint">The whole visible page</span>
          {:else}
            <span class="text-faint"
              >{fileSummary(clip.image.width, clip.image.height, clip.image.size, formatName(imageTypeOf({ type: '', name: clip.image.path }) ?? ''))}</span
            >
          {/if}
        </div>
      </section>

      <aside class="flex flex-col gap-6 lg:pt-1" aria-label="About this clip">
        <div class="flex justify-end">
          <button type="button" class="ctl text-xs text-muted" onclick={() => route.close()}>
            Close <kbd class="key">Esc</kbd>
          </button>
        </div>

        <NoteField note={clip.note} onsave={(note) => library.saveNote(clip.id, note)} />

        {#if isFile || !source}
          <div class="flex flex-col gap-2">
            <p class="text-sm leading-snug break-all text-ink">{baseName(clip.image.path)}</p>
            <span class="truncate text-xs text-muted" title={clip.image.path}>{folder || library.vault?.name || 'Library folder'}</span>
          </div>
        {:else}
          <div class="flex flex-col gap-2">
            <a
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              class="text-sm leading-snug text-ink underline-offset-4 hover:underline">{source.title || source.url}</a
            >
            <span class="flex min-w-0 items-center gap-2 text-xs text-muted">
              {#if source.url}
                <img
                  src={faviconUrl(source.url)}
                  alt=""
                  width="14"
                  height="14"
                  referrerpolicy="no-referrer"
                  class="h-3.5 w-3.5 shrink-0 rounded-[2px]"
                  onerror={(e) => ((e.currentTarget as HTMLImageElement).style.display = 'none')}
                />
              {/if}
              <span class="truncate">{source.domain}</span>
            </span>
          </div>
        {/if}

        <dl class="meta border-t border-rule text-xs">
          <div>
            <dt>{isFile ? 'Added' : 'Clipped'}</dt>
            <dd><time datetime={new Date(clip.createdAt).toISOString()} title={exactTime(clip.createdAt)}>{relativeTime(clip.createdAt, now)}</time></dd>
          </div>
          <div>
            <dt>Kind</dt>
            <dd>{kindLabel(clip.kind)}</dd>
          </div>
          {#if source?.site && source.site !== source.domain && source.site !== source.author}
            <div>
              <dt>Site</dt>
              <dd>{source.site}</dd>
            </div>
          {/if}
          {#if source?.author}
            <div>
              <dt>Author</dt>
              <dd>{source.author}</dd>
            </div>
          {/if}
          {#if source?.published}
            <div>
              <dt>Published</dt>
              <dd>{formatPublished(source.published)}</dd>
            </div>
          {/if}
          {#if !isFile}
            <div>
              <dt>File</dt>
              <dd title={clip.image.path}>{clip.image.path}</dd>
            </div>
          {/if}
        </dl>

        <div class="flex flex-wrap items-center gap-2">
          {#if confirming}
            <p class="w-full text-xs text-ink" role="alert">
              Move this clip to the trash? Its image file goes to the trash in your library folder for {TRASH_DAYS} days.
            </p>
            <button type="button" class="btn btn-danger" onclick={confirmDelete} disabled={deleting}>
              {deleting ? 'Moving…' : 'Move to trash'}
            </button>
            <button type="button" class="btn" onclick={() => (confirming = false)} disabled={deleting}>Cancel</button>
          {:else}
            {#if isFile || !source}
              <button type="button" class="btn btn-primary" onclick={() => openOriginal(clip)}>Open original</button>
            {:else}
              <a href={source.url} target="_blank" rel="noopener noreferrer" class="btn btn-primary">Open source</a>
              <button type="button" class="btn" onclick={() => openOriginal(clip)}>Open image</button>
            {/if}
            <button type="button" class="btn" onclick={() => (confirming = true)}>Delete</button>
          {/if}
          {#if deleteFailed}
            <p class="w-full text-xs text-danger" role="alert">The clip wasn’t deleted. Try again.</p>
          {/if}
          {#if openFailed}
            <p class="w-full text-xs text-muted" role="alert">The image file can’t be read right now.</p>
          {/if}
        </div>
      </aside>
    </div>

    <section class="mt-16 border-t border-rule pt-5 pb-16" aria-labelledby="similar-heading">
      <h2 id="similar-heading" class="mb-5 text-sm text-ink">Similar</h2>
      {#if modelOff}
        <p class="text-sm text-muted">Similar clips need WebGPU, which this browser doesn’t have.</p>
      {:else if similar === null}
        {#if library.failed.has(clip.id)}
          <p class="text-sm text-muted">This clip couldn’t be indexed, so there’s nothing to compare it with.</p>
        {:else}
          <p class="text-sm text-muted" role="status">Finding similar clips…</p>
        {/if}
      {:else if similar.length === 0}
        <p class="text-sm text-muted">Nothing similar yet. It fills in as you clip more.</p>
      {:else}
        {#key clip.id}
          <Grid clips={similar} label="Similar clips" />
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
