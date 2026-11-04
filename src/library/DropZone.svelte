<script lang="ts">
  // Drop image files anywhere on the library to add them. Listens on the
  // window in the capture phase, so a drop over the search field or an
  // open clip still lands here.
  import { formatCount } from './format';
  import { library } from './library.svelte';
  import { route } from './route.svelte';
  import { countImages, SUPPORTED_FORMATS } from './upload';

  let depth = 0;
  let over = $state(false);
  let images = $state(0);

  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;

  function onDragEnter(event: DragEvent) {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth++;
    over = true;
    images = countImages(event.dataTransfer!.items);
  }

  function onDragOver(event: DragEvent) {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer!.dropEffect = images > 0 ? 'copy' : 'none';
  }

  function onDragLeave(event: DragEvent) {
    if (!hasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) over = false;
  }

  function onDrop(event: DragEvent) {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    depth = 0;
    over = false;
    const files = [...event.dataTransfer!.files];
    if (!files.length) return;
    // Show where they go: the grid, top, no search.
    route.home();
    library.clearQuery();
    window.scrollTo({ top: 0, behavior: 'instant' });
    void library.upload(files);
  }

  // The rejected-files note goes away on its own.
  $effect(() => {
    if (!library.rejected.length) return;
    const timer = setTimeout(() => (library.rejected = []), 10_000);
    return () => clearTimeout(timer);
  });

  const rejectedNames = $derived(
    library.rejected
      .slice(0, 3)
      .map((r) => r.name)
      .join(', ') + (library.rejected.length > 3 ? ` and ${library.rejected.length - 3} more` : ''),
  );
</script>

<svelte:window
  ondragentercapture={onDragEnter}
  ondragovercapture={onDragOver}
  ondragleavecapture={onDragLeave}
  ondropcapture={onDrop}
/>

{#if over}
  <div class="drop fixed inset-0 z-50 grid place-items-center bg-canvas/90 p-4 sm:p-8" aria-hidden="true">
    <div class="pointer-events-none grid size-full place-items-center border border-dashed border-ink">
      <div class="text-center">
        {#if images > 0}
          <p class="text-lg text-ink">Drop to add {formatCount(images, 'image', 'images')}</p>
          <p class="mt-2 text-xs text-muted">They’re copied into your library folder and indexed in the background.</p>
        {:else}
          <p class="text-lg text-ink">Only images can be added</p>
          <p class="mt-2 text-xs text-muted">{SUPPORTED_FORMATS}</p>
        {/if}
      </div>
    </div>
  </div>
{/if}

<div class="fixed bottom-4 left-4 z-40 flex max-w-sm flex-col gap-2 sm:bottom-8 sm:left-8" aria-live="polite">
  {#if library.uploading > 0}
    <p class="status">Adding {formatCount(library.uploading, 'image', 'images')}…</p>
  {/if}
  {#if library.rejected.length}
    <button type="button" class="status text-left" onclick={() => (library.rejected = [])}>
      {library.rejected.length === 1 ? 'Not added' : `${library.rejected.length} files not added`}: {rejectedNames}.
      <span class="text-muted">Ponds takes {SUPPORTED_FORMATS}.</span>
    </button>
  {/if}
</div>

<style>
  .status {
    font-size: 0.75rem;
    line-height: 1.4;
    padding: 0.5rem 0.75rem;
    color: var(--color-ink);
    background: var(--color-canvas);
    border: 1px solid var(--color-rule);
    border-radius: var(--radius-card);
  }
  @media (prefers-reduced-motion: no-preference) {
    .drop {
      animation: fade 120ms ease-out;
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
</style>
