<script lang="ts">
  import type { Item } from '../shared/types';
  import { itemHash } from './hash';
  import { itemLabel, sourceLabel } from './format';
  import { acquireImage, releaseImage } from './images';
  import type { Tile } from './layout';
  import { nearViewport } from './visibility';

  let { item, tile }: { item: Item; tile: Tile } = $props();

  let src = $state<string | undefined>();
  let failed = $state(false);
  const label = $derived(itemLabel(item));
  const domain = $derived(sourceLabel(item));

  // Hold the crop's URL only while the block is near the viewport.
  let held: string | null = null;
  let token = 0;

  function show(visible: boolean) {
    const id = item.id;
    if (visible && held !== id) {
      hide();
      held = id;
      const mine = ++token;
      acquireImage(id, 'crop').then((url) => {
        if (mine !== token) return;
        src = url;
        failed = !url;
      });
    } else if (!visible) {
      hide();
    }
  }

  function hide() {
    if (held === null) return;
    releaseImage(held, 'crop');
    held = null;
    token++;
    src = undefined;
  }

  $effect(() => hide);
</script>

<a
  href={itemHash(item.id)}
  class="block-link group absolute top-0 left-0 block outline-none"
  style:width="{tile.width}px"
  style:transform="translate({tile.x}px, {tile.y}px)"
  aria-label="{label}, {domain}"
  data-id={item.id}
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
      <span class="absolute inset-0 grid place-items-center text-xxs text-faint">No image</span>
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
