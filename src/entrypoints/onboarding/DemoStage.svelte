<script lang="ts">
  // One frame of the onboarding demo: a made-up web page on the left, a
  // mini library on the right. Everything is positioned in percentages of
  // the page area so the outline lands on the blocks it points at.
  import { flip } from 'svelte/animate';
  import { fade, fly } from 'svelte/transition';
  import type { FormattedShortcut } from '@/shell/format';
  import type { Phase, Variant } from './demo';

  let {
    variant,
    phase,
    typed,
    shortcut,
    still = false,
  }: {
    variant: Variant;
    phase: Phase;
    typed: string;
    shortcut: FormattedShortcut | null | undefined;
    /** No transitions: for the reduced-motion storyboard. */
    still?: boolean;
  } = $props();

  type Box = { x: number; y: number; w: number; h: number };

  // The made-up page, in % of the page area.
  const TEXT: Box = { x: 6, y: 30, w: 38, h: 20 };
  const CHART: Box = { x: 6, y: 55, w: 38, h: 29 };
  const CARD: Box = { x: 52, y: 15, w: 42, h: 64 };
  const IMAGE: Box = { x: 54, y: 17, w: 38, h: 44 };
  const MARQUEE: Box = { x: 8.5, y: 58, w: 33, h: 24 };
  const COMPOSER: Record<Variant, Box> = {
    point: { x: 62, y: 82, w: 32, h: 9 },
    drag: { x: 9.5, y: 85, w: 32, h: 9 },
  };

  const keys = $derived(shortcut?.keys ?? ['⌃', '.']);

  const cursor = $derived.by((): { x: number; y: number } => {
    switch (phase) {
      case 'hover-text':
        return { x: 24, y: 41 };
      case 'hover-image':
      case 'widen':
      case 'click':
      case 'typing':
      case 'enter':
        if (variant === 'point') return { x: 71, y: 37 };
        return { x: MARQUEE.x + MARQUEE.w, y: MARQUEE.y + MARQUEE.h };
      case 'drag-start':
        return { x: MARQUEE.x, y: MARQUEE.y };
      case 'drag':
        return { x: MARQUEE.x + MARQUEE.w, y: MARQUEE.y + MARQUEE.h };
      default:
        return { x: 36, y: 93 };
    }
  });

  const outline = $derived.by((): Box | null => {
    if (variant === 'drag') return null;
    if (phase === 'hover-text') return TEXT;
    if (phase === 'hover-image') return IMAGE;
    if (phase === 'widen' || phase === 'click' || phase === 'enter') return CARD;
    return null;
  });

  const marquee = $derived.by((): Box | null => {
    if (variant !== 'drag') return null;
    if (phase === 'drag-start') return { x: MARQUEE.x, y: MARQUEE.y, w: 0, h: 0 };
    if (phase === 'drag' || phase === 'click' || phase === 'enter') return MARQUEE;
    return null;
  });

  const selecting = $derived(phase !== 'rest' && phase !== 'typing' && phase !== 'saved' && phase !== 'library');
  const composerOpen = $derived(phase === 'click' || phase === 'enter');
  const toast = $derived(phase === 'saved' || phase === 'typing');
  const pressed = $derived(phase === 'click' || phase === 'drag-start' || phase === 'drag');

  // The library: two columns of earlier clips, the new one lands top left.
  type Tile = { id: string; ratio: number; kind: 'photo' | 'text' | 'chart' | 'plain' | 'card' | 'new-chart' };
  const BASE: Tile[][] = [
    [
      { id: 'a', ratio: 4 / 3, kind: 'photo' },
      { id: 'b', ratio: 3 / 4, kind: 'plain' },
      { id: 'c', ratio: 1, kind: 'text' },
    ],
    [
      { id: 'd', ratio: 1, kind: 'text' },
      { id: 'e', ratio: 4 / 5, kind: 'photo' },
      { id: 'f', ratio: 16 / 9, kind: 'plain' },
    ],
  ];
  const columns = $derived.by(() => {
    if (phase !== 'library') return BASE;
    const fresh: Tile =
      variant === 'point' ? { id: 'new-card', ratio: 42 / 52, kind: 'card' } : { id: 'new-chart', ratio: 33 / 20, kind: 'new-chart' };
    return [[fresh, ...BASE[0]!], BASE[1]!];
  });

  const box = (b: Box) => `left:${b.x}%;top:${b.y}%;width:${b.w}%;height:${b.h}%`;
  const ms = (n: number) => (still ? 0 : n);
</script>

<div class="stage" class:still aria-hidden="true">
  <!-- Browser -->
  <div class="window">
    <div class="bar">
      <span class="url">field-notes.example/issue-12</span>
    </div>
    <div class="page" class:selecting>
      <!-- Page content -->
      <span class="blk" style="left:6%;top:5%;width:9%;height:3%"></span>
      {#each [70, 78, 86] as x (x)}
        <span class="blk faint" style="left:{x}%;top:5.6%;width:6%;height:1.8%"></span>
      {/each}
      <span class="blk strong" style="left:6%;top:15%;width:40%;height:4.5%"></span>
      <span class="blk strong" style="left:6%;top:21.5%;width:28%;height:4.5%"></span>
      {#each [0, 1, 2, 3, 4] as i (i)}
        <span class="blk faint" style="left:6%;top:{31 + i * 4}%;width:{i === 4 ? 24 : 38}%;height:2%"></span>
      {/each}

      <div class="chart" style={box(CHART)}>
        {#each [38, 62, 54, 80, 46, 30, 22] as h, i (i)}
          <span style="height:{h}%"></span>
        {/each}
      </div>

      <div class="card" style={box(CARD)}></div>
      <div class="photo" style={box(IMAGE)}>
        <span class="sun"></span>
        <span class="hill"></span>
      </div>
      <span class="blk" style="left:54%;top:65%;width:30%;height:2.4%"></span>
      <span class="blk faint" style="left:54%;top:70%;width:20%;height:2.4%"></span>

      <!-- Selector overlay -->
      {#if outline}
        <div class="outline" class:flash={phase === 'enter'} style={box(outline)}></div>
      {/if}
      {#if marquee}
        <div class="marquee" class:flash={phase === 'enter'} class:growing={phase === 'drag'} style={box(marquee)}></div>
      {/if}

      {#if phase === 'widen'}
        <span class="cap lit arrow" style="left:{CARD.x}%;top:{CARD.y - 7.5}%" transition:fade={{ duration: ms(120) }}
          >↑</span
        >
      {/if}

      {#if composerOpen}
        <div
          class="composer"
          style={box(COMPOSER[variant])}
          in:fly={{ y: 6, duration: ms(160) }}
          out:fade={{ duration: ms(140) }}
        >
          <span>● Record</span>
          <span class="save">Save ↵</span>
        </div>
      {/if}

      {#if phase === 'key'}
        <div class="hud" transition:fade={{ duration: ms(160) }}>
          {#each keys as key, i (i)}
            <span class="cap big lit">{key}</span>
          {/each}
        </div>
      {/if}

      {#if toast}
        <div class="toast" in:fly={{ y: -6, duration: ms(200) }} out:fade={{ duration: ms(160) }}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8.5 3 3 7-7" /></svg>
          Stored to Ponds
          <span class="typed">{typed || 'Add a comment'}<span class="caret"></span></span>
        </div>
      {/if}

      <svg
        class="cursor"
        class:pressed
        class:cross={phase === 'drag' || phase === 'drag-start'}
        class:slow={phase === 'drag'}
        style="left:{cursor.x}%;top:{cursor.y}%"
        viewBox="0 0 16 20"
      >
        {#if phase === 'drag' || phase === 'drag-start'}
          <g stroke="var(--color-ink)" stroke-width="1" stroke-opacity=".8">
            <circle r="5" fill="var(--color-ink)" fill-opacity=".09" stroke-opacity=".6" />
            <path d="M-10 0H10M0 -10V10" />
          </g>
        {:else}
          <path d="M1 1v15l4-3.6 2.7 6 2.6-1.1-2.7-5.9H13z" />
        {/if}
      </svg>
    </div>
  </div>

  <!-- Library -->
  <div class="library">
    <div class="lib-title">Library</div>
    <div class="cols">
      {#each columns as column, c (c)}
        <div class="col">
          {#each column as tile (tile.id)}
            <div
              class="tile {tile.kind}"
              class:fresh={tile.id.startsWith('new')}
              style="aspect-ratio:{tile.ratio}"
              animate:flip={{ duration: ms(450) }}
              in:fly={{ x: -60, y: -20, duration: ms(520), opacity: 0 }}
            >
              {#if tile.kind === 'card'}
                <span class="mini-photo"><span class="sun"></span><span class="hill"></span></span>
                <span class="mini-line"></span>
              {:else if tile.kind === 'new-chart'}
                <span class="mini-bars">
                  {#each [38, 62, 54, 80, 46] as h, i (i)}<span style="height:{h}%"></span>{/each}
                </span>
              {/if}
            </div>
          {/each}
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .stage {
    --line: color-mix(in srgb, var(--color-ink) 9%, transparent);
    --line-faint: color-mix(in srgb, var(--color-ink) 6%, transparent);
    --line-strong: color-mix(in srgb, var(--color-ink) 16%, transparent);
    container-type: inline-size;
    display: grid;
    grid-template-columns: 68fr 32fr;
    grid-template-rows: minmax(0, 1fr);
    aspect-ratio: 16 / 9.4;
    border: 1px solid var(--color-rule);
    border-radius: var(--radius-card);
    background: var(--color-canvas);
    overflow: hidden;
    user-select: none;
  }

  /* Browser window */
  .window {
    display: flex;
    flex-direction: column;
    border-right: 1px solid var(--color-rule);
    min-width: 0;
  }
  .bar {
    display: flex;
    align-items: center;
    height: 6.2cqw;
    flex: none;
    padding: 0 2cqw;
    border-bottom: 1px solid var(--color-rule);
  }
  .url {
    font-size: 1.25cqw;
    color: var(--color-faint);
    background: var(--color-surface);
    border-radius: 999px;
    padding: 0.5cqw 1.4cqw;
  }
  .page {
    position: relative;
    flex: 1;
    overflow: hidden;
  }
  .page > * {
    position: absolute;
  }
  .blk {
    background: var(--line);
    border-radius: 1px;
  }
  .blk.faint {
    background: var(--line-faint);
  }
  .blk.strong {
    background: var(--line-strong);
  }
  .chart {
    display: flex;
    align-items: flex-end;
    gap: 3%;
    padding: 3% 4% 0;
    border-bottom: 1px solid var(--line-strong);
  }
  .chart span {
    flex: 1;
    background: var(--line-strong);
  }
  .card {
    border: 1px solid var(--color-rule);
  }
  .photo,
  .mini-photo {
    background: var(--line);
    overflow: hidden;
  }
  .photo .sun,
  .mini-photo .sun {
    position: absolute;
    left: 58%;
    top: 22%;
    width: 18%;
    aspect-ratio: 1;
    border-radius: 50%;
    background: var(--line-strong);
  }
  .photo .hill,
  .mini-photo .hill {
    position: absolute;
    left: -10%;
    right: -10%;
    bottom: -40%;
    height: 75%;
    border-radius: 50% 50% 0 0;
    background: var(--line-strong);
  }

  /* Selector */
  .page.selecting {
    cursor: none;
  }
  .outline,
  .marquee {
    border: 1.5px solid var(--color-ink);
    background: color-mix(in srgb, var(--color-ink) 4%, transparent);
    transition:
      left 140ms ease-out,
      top 140ms ease-out,
      width 140ms ease-out,
      height 140ms ease-out,
      background 200ms;
  }
  .marquee {
    border-style: dashed;
    transition: none;
  }
  .marquee.growing {
    transition:
      width 1000ms cubic-bezier(0.45, 0, 0.3, 1),
      height 1000ms cubic-bezier(0.45, 0, 0.3, 1);
  }
  .flash {
    background: color-mix(in srgb, var(--color-ink) 14%, transparent);
  }
  .composer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.4cqw 0.4cqw 0.4cqw 1.2cqw;
    background: #171717;
    color: white;
    border-radius: 999px;
    font-size: 1.3cqw;
    white-space: nowrap;
  }
  .save {
    display: grid;
    place-items: center;
    height: 100%;
    padding: 0 1.4cqw;
    border-radius: 999px;
    color: #171717;
    background: white;
  }
  .typed {
    flex-basis: 100%;
    background: var(--color-surface);
    padding: 0.6cqw;
    border-radius: 0.5cqw;
  }
  .caret {
    display: inline-block;
    vertical-align: middle;
    width: 1px;
    height: 1.6cqw;
    background: var(--color-ink);
    animation: blink 1s steps(1) infinite;
  }
  /* Key caps */
  .cap {
    display: inline-grid;
    place-items: center;
    min-width: 2.3cqw;
    height: 2.3cqw;
    padding: 0 0.5cqw;
    border: 1px solid var(--color-rule);
    border-radius: 3px;
    background: var(--color-canvas);
    color: var(--color-ink);
    font-size: 1.25cqw;
    line-height: 1;
    transition:
      background 120ms,
      color 120ms,
      border-color 120ms;
  }
  .cap.lit {
    background: var(--color-ink);
    border-color: var(--color-ink);
    color: var(--color-canvas);
  }
  .cap.big {
    min-width: 6cqw;
    height: 6cqw;
    font-size: 3cqw;
    border-radius: 6px;
  }
  .hud {
    left: 50%;
    top: 42%;
    translate: -50% -50%;
    display: flex;
    gap: 0.8cqw;
    padding: 1.4cqw;
    background: var(--color-canvas);
    border: 1px solid var(--color-rule);
    border-radius: 8px;
  }

  .toast {
    right: 4%;
    top: 5%;
    width: 25cqw;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6cqw;
    padding: 1cqw;
    background: var(--color-canvas);
    color: var(--color-ink);
    box-shadow: 0 1px 10px #0002;
    border-radius: 1cqw;
    font-size: 1.3cqw;
  }
  .toast svg {
    width: 1.4cqw;
    height: 1.4cqw;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
  }

  .cursor {
    width: 2cqw;
    height: 2.5cqw;
    margin: -0.1cqw 0 0 -0.1cqw;
    fill: var(--color-ink);
    stroke: var(--color-canvas);
    stroke-width: 1;
    transform-origin: 0 0;
    transition:
      left 650ms cubic-bezier(0.45, 0, 0.2, 1),
      top 650ms cubic-bezier(0.45, 0, 0.2, 1),
      scale 120ms;
    z-index: 2;
  }
  .cursor.cross { overflow: visible; }
  .cursor.slow {
    transition:
      left 1000ms cubic-bezier(0.45, 0, 0.3, 1),
      top 1000ms cubic-bezier(0.45, 0, 0.3, 1),
      scale 120ms;
  }
  .cursor.pressed {
    scale: 0.85;
  }

  /* Library */
  .library {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    padding: 0 1.6cqw;
  }
  .lib-title {
    display: flex;
    align-items: center;
    height: 6.2cqw;
    flex: none;
    font-size: 1.3cqw;
    color: var(--color-muted);
  }
  .cols {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1cqw;
    overflow: hidden;
    flex: 1;
    min-height: 0;
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 1cqw;
  }
  .tile {
    position: relative;
    flex: none;
    background: var(--line-faint);
    overflow: hidden;
  }
  .tile.photo {
    background: var(--line);
  }
  .tile.text {
    background: repeating-linear-gradient(
      to bottom,
      transparent 0 14%,
      var(--line) 14% 20%
    );
    background-clip: content-box;
    padding: 12% 14%;
    box-shadow: inset 0 0 0 1px var(--color-rule);
  }
  .tile.fresh {
    box-shadow: inset 0 0 0 1.5px var(--color-ink);
    background: var(--color-canvas);
  }
  .tile.card {
    display: flex;
    flex-direction: column;
    gap: 6%;
    padding: 5%;
  }
  .mini-photo {
    position: relative;
    flex: 1;
  }
  .mini-line {
    height: 5%;
    width: 70%;
    background: var(--line);
  }
  .mini-bars {
    position: absolute;
    inset: 12% 10% 10%;
    display: flex;
    align-items: flex-end;
    gap: 6%;
    border-bottom: 1px solid var(--line-strong);
  }
  .mini-bars span {
    flex: 1;
    background: var(--line-strong);
  }

  .still *,
  .still {
    transition: none !important;
    animation: none !important;
  }

  @keyframes blink {
    50% {
      opacity: 0;
    }
  }
</style>
