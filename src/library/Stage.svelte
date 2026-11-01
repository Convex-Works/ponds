<script lang="ts">
  // The crop drawn large. Zooming out grows the crop back into the whole
  // viewport screenshot it was cut from, in one continuous motion: the
  // viewport starts transformed and clipped so its crop area sits exactly
  // where the crop was, then settles to its full size.
  import { tick, untrack } from 'svelte';
  import type { Item } from '../shared/types';
  import { fitRect, insetFor, rectToPercent, transformOnto, type PercentRect } from './geometry';
  import { itemLabel } from './format';
  import { acquireImage, releaseImage } from './images';

  let { item, zoomed = $bindable(false) }: { item: Item; zoomed?: boolean } = $props();

  const MS = 460;
  const EASE = 'cubic-bezier(0.2, 0, 0, 1)';
  /** Don't blow small clips up past twice the size they had on the page. */
  const MAX_SCALE = 2;

  // An item never changes identity inside one Stage (the parent keys it by id).
  const id = untrack(() => item.id);
  const hasCrop = untrack(() => !!item.crop);
  const label = $derived(itemLabel(item));
  const shot = $derived(item.screenshot);
  const dpr = $derived(shot.dpr > 0 ? shot.dpr : 1);
  const cropPct = $derived(item.crop ? rectToPercent(item.crop, shot) : null);
  const selectionPct = $derived(item.selection ? rectToPercent(item.selection, shot) : null);

  let areaWidth = $state(0);
  let areaHeight = $state(0);
  const area = $derived({ width: areaWidth, height: areaHeight });
  const shotCss = $derived({ width: shot.width / dpr, height: shot.height / dpr });
  const cropCss = $derived(item.crop ? { width: item.crop.width / dpr, height: item.crop.height / dpr } : shotCss);
  const cropBox = $derived(fitRect(cropCss, area, MAX_SCALE));
  const viewBox = $derived(fitRect(shotCss, area, MAX_SCALE));

  let cropSrc = $state<string | undefined>();
  let viewSrc = $state<string | undefined>();
  let cropMissing = $state(false);
  let viewLoading: Promise<string | undefined> | undefined;
  let decoded = false;

  $effect(() => {
    let alive = true;
    acquireImage(id, 'crop').then((url) => {
      if (!alive) return;
      cropSrc = url;
      cropMissing = !url;
    });
    // Fetch the viewport up front so the first zoom has nothing to wait for.
    // Page clips have no crop: their "crop" image is the viewport itself.
    if (hasCrop) viewLoading = acquireImage(id, 'viewport').then((url) => (alive ? (viewSrc = url) : undefined));
    return () => {
      alive = false;
      releaseImage(id, 'crop');
      if (hasCrop) releaseImage(id, 'viewport');
    };
  });

  let wrapper = $state<HTMLElement>();
  let overlay = $state<HTMLElement>();
  let busy = false;

  function reducedMotion(): boolean {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function cropFrames(p: PercentRect): Keyframe[] {
    const t = transformOnto(viewBox, p, cropBox);
    return [
      { transform: `translate(${t.x}px, ${t.y}px) scale(${t.sx}, ${t.sy})`, clipPath: insetFor(p) },
      { transform: 'translate(0px, 0px) scale(1, 1)', clipPath: 'inset(0% 0% 0% 0%)' },
    ];
  }

  async function ensureViewport(): Promise<boolean> {
    const url = viewSrc ?? (await viewLoading);
    if (!url) return false;
    if (!decoded) {
      const img = new Image();
      img.src = url;
      await img.decode().catch(() => {});
      decoded = true;
    }
    return true;
  }

  export async function setZoom(out: boolean): Promise<void> {
    if (!cropPct || out === zoomed || busy) return;
    busy = true;
    try {
      const motion = !reducedMotion();
      if (out) {
        if (!(await ensureViewport())) return;
        zoomed = true;
        await tick();
        if (motion && wrapper) {
          wrapper.animate(cropFrames(cropPct), { duration: MS, easing: EASE });
          overlay?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MS, easing: EASE });
        }
      } else {
        if (motion && wrapper) {
          overlay?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MS * 0.8, easing: EASE, fill: 'forwards' });
          const back = wrapper.animate(cropFrames(cropPct).reverse(), { duration: MS * 0.8, easing: EASE, fill: 'forwards' });
          await back.finished.catch(() => {});
        }
        zoomed = false;
      }
    } finally {
      busy = false;
    }
  }

  export function toggle(): Promise<void> {
    return setZoom(!zoomed);
  }

  function box(r: { x: number; y: number; width: number; height: number }): string {
    return `left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px`;
  }

  function pct(p: PercentRect): string {
    return `left:${p.left}%;top:${p.top}%;width:${p.width}%;height:${p.height}%`;
  }
</script>

<div class="stage relative overflow-hidden" bind:clientWidth={areaWidth} bind:clientHeight={areaHeight}>
  {#if areaWidth > 0}
    {#if !zoomed}
      <button
        type="button"
        tabindex="-1"
        class="absolute block overflow-hidden rounded-card bg-surface {cropPct ? 'cursor-zoom-out' : 'cursor-default'}"
        style={box(cropBox)}
        disabled={!cropPct}
        aria-label="Zoom out to the whole page"
        onclick={() => setZoom(true)}
      >
        {#if cropSrc}
          <img src={cropSrc} alt={label} class="h-full w-full object-contain" draggable="false" />
        {:else if cropMissing}
          <span class="grid h-full place-items-center text-xs text-faint">The image for this clip is missing.</span>
        {/if}
      </button>
    {:else}
      <button
        type="button"
        tabindex="-1"
        bind:this={wrapper}
        class="absolute block origin-top-left cursor-zoom-in overflow-hidden bg-surface"
        style={box(viewBox)}
        aria-label="Zoom back in to the clip"
        onclick={() => setZoom(false)}
      >
        <img src={viewSrc} alt="The whole page around the clip" class="h-full w-full" draggable="false" />
        <span bind:this={overlay} class="pointer-events-none absolute inset-0" aria-hidden="true">
          {#if cropPct}<span class="window absolute" style={pct(cropPct)}></span>{/if}
          {#if selectionPct}<span class="selection absolute" style={pct(selectionPct)}></span>{/if}
        </span>
      </button>
    {/if}
  {/if}
</div>

<style>
  .stage {
    height: min(62vh, 36rem);
  }
  @media (min-width: 1024px) {
    .stage {
      /* Header, top padding and the zoom control stay in view. */
      height: max(20rem, calc(100vh - 11rem));
    }
  }
  /* What was saved stays bright; the rest of the page dims back. */
  .window {
    box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0.42);
  }
  /* What was picked, outlined so it reads on light and dark pages alike. */
  .selection {
    outline: 1px solid rgb(255 255 255 / 0.95);
    box-shadow: 0 0 0 2px rgb(0 0 0 / 0.85);
  }
</style>
