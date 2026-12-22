<script lang="ts">
  import { untrack } from 'svelte';
  import { isVideoClip } from '../shared/clip';
  import type { Clip } from '../shared/types';
  import { clipHash } from './hash';
  import { clipLabel, formatDuration, sourceLabel } from './format';
  import { acquireImage, releaseImage } from './images';
  import type { Tile } from './layout';
  import { library } from './library.svelte';
  import { nearViewport } from './visibility';

  let { clip, tile }: { clip: Clip; tile: Tile } = $props();

  let src = $state<string | undefined>();
  let failed = $state(false);
  const label = $derived(clipLabel(clip));
  const domain = $derived(sourceLabel(clip));
  const duration = $derived(isVideoClip(clip) ? formatDuration(clip.media.duration ?? 0) : '');

  // Hold the image's URL only while the block is near the viewport. The grid
  // keys blocks by id and image hash, so the URL's key never changes here.
  let held = false;
  let visible = false;
  let token = 0;

  function show(near: boolean) {
    visible = near;
    if (near && !held) {
      held = true;
      const mine = ++token;
      const requested = clip;
      acquireImage(requested, 'image').then((url) => {
        if (!url && mine === token) held = false; // a miss holds nothing
        if (mine !== token) return;
        src = url;
        failed = !url;
        if (!url && visible && requested !== clip) show(true);
      });
    } else if (!near) {
      hide();
    }
  }

  function hide() {
    if (!held) return;
    releaseImage(clip, 'image');
    held = false;
    token++;
    src = undefined;
  }

  // The scan can publish a clip before its poster. A clip update or renewed access retries a miss.
  $effect(() => {
    void clip;
    void library.reconnected;
    untrack(() => {
      if (visible && failed) show(true);
    });
  });

  $effect(() => hide);
</script>

<a
  href={clipHash(clip.id)}
  class="block-link group absolute top-0 left-0 block outline-none"
  style:width="{tile.width}px"
  style:transform="translate({tile.x}px, {tile.y}px)"
  aria-label={duration ? `${label}, video ${duration}, ${domain}` : `${label}, ${domain}`}
  data-id={clip.id}
>
  <div
    class="relative overflow-hidden rounded-card bg-surface"
    style:height="{tile.height}px"
    {@attach nearViewport(show)}
  >
    {#if src}
      <img
        {src}
        alt={label}
        decoding="async"
        draggable="false"
        class="h-full w-full select-none {tile.fit === 'cover' ? 'object-cover object-top' : 'object-contain'}"
      />
    {:else if failed}
      <span class="absolute inset-0 grid place-items-center text-xxs text-faint">{duration ? 'No preview' : 'No image'}</span>
    {/if}
    {#if duration}
      <span aria-hidden="true" class="absolute right-1.5 bottom-1.5 rounded-card bg-canvas px-1 text-xxs leading-4 text-ink tabular-nums">{duration}</span>
    {/if}
    <span class="frame pointer-events-none absolute inset-0 rounded-card"></span>
  </div>
  <span class="caption block" aria-hidden="true">
    <span class="block truncate text-xs text-muted transition-colors group-hover:text-ink">{label}</span>
    <span class="block truncate text-xxs text-faint">{domain}</span>
  </span>
</a>

<style>
  /* Fixed in px: the grid reserves exactly this much under each image (Grid's CAPTION). */
  .caption {
    height: 40px;
    padding-top: 8px;
    line-height: 16px;
  }
  /* A hairline that darkens on hover and thickens for keyboard focus. */
  .frame {
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-ink) 6%, transparent);
    transition: box-shadow 120ms ease-out;
  }
  .block-link:hover .frame {
    box-shadow: inset 0 0 0 1px var(--color-ink);
  }
  .block-link:focus-visible .frame {
    box-shadow: inset 0 0 0 2px var(--color-accent);
  }
  .block-link:focus-visible .text-muted {
    color: var(--color-ink);
  }
  @media (prefers-reduced-motion: reduce) {
    .frame,
    .text-muted {
      transition: none;
    }
  }
</style>
