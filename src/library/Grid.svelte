<script lang="ts">
  import type { Clip } from '../shared/types';
  import Block from './Block.svelte';
  import { aspectOf, gridMetrics, masonry } from './layout';

  let {
    clips,
    label,
  }: {
    clips: readonly Clip[];
    /** Accessible name of the list. */
    label: string;
  } = $props();

  /** How many blocks to add each time the end comes near. */
  const BATCH = 60;

  /** Caption under each image: 8px gap + two 16px lines (see Block). */
  const CAPTION = 40;
  const ROW_GAP = 28;

  let width = $state(0);
  /** Last real width; a hidden grid reports 0 and must keep its layout. */
  let lastWidth = $state(0);
  $effect(() => {
    if (width > 0) lastWidth = width;
  });

  let count = $state(BATCH);
  const shown = $derived(clips.slice(0, count));

  const metrics = $derived(gridMetrics(lastWidth));
  const layout = $derived(
    lastWidth > 0
      ? masonry(
          shown.map((clip) => aspectOf(clip)),
          { ...metrics, caption: CAPTION, rowGap: ROW_GAP },
        )
      : { tiles: [], height: 0 },
  );

  // Grow while the sentinel below the last row is near the viewport.
  let nearEnd = $state(false);
  let frame = 0;
  $effect(() => {
    if (!nearEnd || shown.length >= clips.length) return;
    const next = shown.length + BATCH;
    frame = requestAnimationFrame(() => (count = next));
    return () => cancelAnimationFrame(frame);
  });

  function sentinel(node: Element) {
    const io = new IntersectionObserver(([entry]) => (nearEnd = !!entry?.isIntersecting), {
      rootMargin: '0px 0px 1200px 0px',
    });
    io.observe(node);
    return () => io.disconnect();
  }
</script>

<div bind:clientWidth={width} class="w-full">
  <div role="list" aria-label={label} class="relative w-full" style:height="{layout.height}px">
    <!-- Keyed by the image's hash too, so an edited file loads afresh. -->
    {#each shown as clip, i (`${clip.id}:${clip.image.sha256}`)}
      {@const tile = layout.tiles[i]}
      {#if tile}
        <div role="listitem" class="contents">
          <Block {clip} {tile} />
        </div>
      {/if}
    {/each}
  </div>
  <div {@attach sentinel} class="h-px w-full" aria-hidden="true"></div>
</div>
