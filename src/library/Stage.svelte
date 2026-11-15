<script lang="ts">
  // The clip's image drawn large, or its video playing. For element and
  // region clips, zooming out grows the crop back into the whole viewport
  // screenshot it was cut from, in one continuous motion: the viewport starts
  // transformed and clipped so its crop area sits exactly where the crop was,
  // then settles to its full size.
  import { tick, untrack } from 'svelte';
  import { isVideoClip } from '../shared/clip';
  import type { Clip } from '../shared/types';
  import { fitRect, insetFor, rectToPercent, transformOnto, type PercentRect } from './geometry';
  import { clipLabel } from './format';
  import { acquireImage, originalFile, releaseImage } from './images';
  import { library } from './library.svelte';

  let { clip, zoomed = $bindable(false) }: { clip: Clip; zoomed?: boolean } = $props();

  const MS = 460;
  const EASE = 'cubic-bezier(0.2, 0, 0, 1)';
  /** Don't blow small clips up past twice the size they had on the page. */
  const MAX_SCALE = 2;

  // A clip's image never changes inside one Stage (the parent keys it by id and hash).
  const capture = untrack(() => clip.capture);
  const video = untrack(() => isVideoClip(clip));
  const autoplay = !reducedMotion();
  const label = $derived(clipLabel(clip));
  const dpr = capture && capture.viewport.dpr > 0 ? capture.viewport.dpr : 1;
  const cropPct = capture ? rectToPercent(capture.crop, capture.viewport) : null;
  const selectionPct = capture?.selection ? rectToPercent(capture.selection, capture.viewport) : null;

  let areaWidth = $state(0);
  let areaHeight = $state(0);
  const area = $derived({ width: areaWidth, height: areaHeight });
  const imageCss = $derived({ width: clip.media.width / dpr, height: clip.media.height / dpr });
  const shotCss = capture ? { width: capture.viewport.width / dpr, height: capture.viewport.height / dpr } : null;
  const imageBox = $derived(fitRect(imageCss, area, MAX_SCALE));
  const viewBox = $derived(fitRect(shotCss ?? imageCss, area, MAX_SCALE));

  let imageSrc = $state<string | undefined>();
  let viewSrc = $state<string | undefined>();
  let videoSrc = $state<string | undefined>();
  let imageMissing = $state(false);
  let videoMissing = $state(false);
  let viewLoading: Promise<string | undefined> | undefined;
  let decoded = false;

  // A miss holds nothing, so only what was found is released.
  let alive = true;
  let imageHeld = false;
  let viewHeld = false;

  function loadImage() {
    imageHeld = true;
    acquireImage(clip, 'image').then((url) => {
      if (!url) imageHeld = false;
      if (!alive) return;
      imageSrc = url;
      imageMissing = !url;
    });
  }

  /** The video plays from its file, as an object URL held until the Stage goes. */
  function loadVideo() {
    videoMissing = false;
    originalFile(clip).then(
      (blob) => {
        if (!alive) return;
        if (blob) videoSrc = URL.createObjectURL(blob);
        videoMissing = !blob;
      },
      (error: unknown) => {
        console.warn('[ponds] could not read the video of', clip.id, error);
        if (alive) videoMissing = true;
      },
    );
  }

  function loadViewport() {
    viewHeld = true;
    viewLoading = acquireImage(clip, 'viewport').then((url) => {
      if (!url) viewHeld = false;
      return alive ? (viewSrc = url) : undefined;
    });
  }

  $effect(() => {
    untrack(() => {
      loadImage();
      if (video) loadVideo();
      // Fetch the viewport up front so the first zoom has nothing to wait for.
      if (capture) loadViewport();
    });
    return () => {
      alive = false;
      if (imageHeld) releaseImage(clip, 'image');
      if (viewHeld) releaseImage(clip, 'viewport');
      if (videoSrc) URL.revokeObjectURL(videoSrc);
    };
  });

  // Images that couldn't be read (folder locked) are tried again once the folder is back.
  $effect(() => {
    void library.reconnected;
    untrack(() => {
      if (imageMissing && !imageHeld) loadImage();
      if (video && videoMissing) loadVideo();
      if (capture && !viewSrc && !viewHeld) loadViewport();
    });
  });

  let wrapper = $state<HTMLElement>();
  let overlay = $state<HTMLElement>();
  let busy = false;

  function reducedMotion(): boolean {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function cropFrames(p: PercentRect): Keyframe[] {
    const t = transformOnto(viewBox, p, imageBox);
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
    {#if !zoomed && video}
      <div class="absolute overflow-hidden rounded-card bg-surface" style={box(imageBox)}>
        {#if videoSrc}
          <video src={videoSrc} poster={imageSrc} aria-label={label} controls loop muted playsinline {autoplay} class="h-full w-full object-contain"
          ></video>
        {:else if videoMissing}
          <span class="grid h-full place-items-center text-xs text-faint">The video file can’t be read right now.</span>
        {/if}
      </div>
    {:else if !zoomed}
      <button
        type="button"
        tabindex="-1"
        class="absolute block overflow-hidden rounded-card bg-surface {cropPct ? 'cursor-zoom-out' : 'cursor-default'}"
        style={box(imageBox)}
        disabled={!cropPct}
        aria-label="Zoom out to the whole page"
        onclick={() => setZoom(true)}
      >
        {#if imageSrc}
          <img src={imageSrc} alt={label} class="h-full w-full object-contain" draggable="false" />
        {:else if imageMissing}
          <span class="grid h-full place-items-center text-xs text-faint">The image file can’t be read right now.</span>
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
