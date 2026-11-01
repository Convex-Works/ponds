<script lang="ts">
  // Plays the demo script in a loop, alternating pointing and dragging.
  // With reduced motion it shows the same frames side by side, still.
  import { MediaQuery } from 'svelte/reactivity';
  import ShortcutKeys from '@/shell/ShortcutKeys.svelte';
  import type { FormattedShortcut } from '@/shell/format';
  import DemoStage from './DemoStage.svelte';
  import { NOTES, SCRIPTS, TYPE_MS, stepOf, type Phase, type Variant } from './demo';

  let { shortcut }: { shortcut: FormattedShortcut | null | undefined } = $props();

  const reducedMotion = new MediaQuery('prefers-reduced-motion: reduce');

  let variant = $state<Variant>('point');
  let phase = $state<Phase>('rest');
  let typed = $state('');
  const step = $derived(stepOf(phase));

  $effect(() => {
    if (reducedMotion.current) return;
    const playing = variant;
    let cancelled = false;
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    (async () => {
      for (const beat of SCRIPTS[playing]) {
        if (cancelled) return;
        phase = beat.phase;
        if (beat.phase === 'rest') typed = '';
        if (beat.phase === 'typing') {
          const note = NOTES[playing];
          for (let i = 1; i <= note.length && !cancelled; i++) {
            typed = note.slice(0, i);
            await wait(TYPE_MS);
          }
          await wait(beat.ms - note.length * TYPE_MS);
        } else {
          await wait(beat.ms);
        }
      }
      if (!cancelled) variant = playing === 'point' ? 'drag' : 'point';
    })();

    return () => {
      cancelled = true;
    };
  });

  const steps = $derived([
    { title: 'Press', keys: true },
    {
      title: variant === 'drag' ? 'Drag a box over anything' : 'Point at something',
      detail: variant === 'drag' ? 'Works on video, canvas and odd layouts' : '↑ widens to what’s around it',
    },
    { title: 'Click, add a note, Enter', detail: 'The note is optional' },
    { title: 'Find it in your library', detail: 'Search it later by what it shows or means' },
  ]);

  const STILL_FRAMES: { variant: Variant; phase: Phase; typed: string; caption: string }[] = [
    { variant: 'point', phase: 'key', typed: '', caption: 'Press the shortcut on any page.' },
    { variant: 'point', phase: 'widen', typed: '', caption: 'Point at something. ↑ widens to what’s around it.' },
    { variant: 'point', phase: 'typing', typed: NOTES.point, caption: 'Click, add a note if you like, press Enter.' },
    { variant: 'point', phase: 'library', typed: '', caption: 'It’s saved to your library.' },
    { variant: 'drag', phase: 'drag', typed: '', caption: 'Or drag to draw a box around anything.' },
  ];
</script>

{#if reducedMotion.current}
  <ol class="grid gap-x-6 gap-y-8 sm:grid-cols-2">
    {#each STILL_FRAMES as frame, i (i)}
      <li>
        <DemoStage variant={frame.variant} phase={frame.phase} typed={frame.typed} {shortcut} still />
        <p class="mt-2.5 text-[13px] text-muted">
          {#if i < 4}<span class="mr-1.5 text-ink tabular-nums">{i + 1}</span>{/if}{frame.caption}
        </p>
      </li>
    {/each}
  </ol>
{:else}
  <div>
    <div class="mb-3 flex items-center justify-end gap-1 text-[12px]" role="group" aria-label="Demo">
      {#each [{ id: 'point', label: 'Point and click' }, { id: 'drag', label: 'Drag a box' }] as option (option.id)}
        <button
          type="button"
          class={[
            'h-7 rounded-card px-2.5 transition-colors',
            variant === option.id ? 'bg-surface text-ink' : 'text-muted hover:text-ink',
          ]}
          aria-pressed={variant === option.id}
          onclick={() => (variant = option.id as Variant)}>{option.label}</button
        >
      {/each}
    </div>

    <DemoStage {variant} {phase} {typed} {shortcut} />

    <ol class="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
      {#each steps as s, i (i)}
        <li class={['border-t pt-2.5 transition-colors duration-200', step === i ? 'border-ink' : 'border-rule']}>
          <p class={['text-[13px] transition-colors duration-200', step === i ? 'text-ink' : 'text-muted']}>
            <span class="mr-1.5 tabular-nums">{i + 1}</span>
            {#if s.keys}
              {s.title} <ShortcutKeys {shortcut} size="sm" lit={step === 0} unset="your shortcut" />
            {:else}
              {s.title}
            {/if}
          </p>
          {#if s.detail}<p class="mt-0.5 text-[12px] text-faint">{s.detail}</p>{/if}
        </li>
      {/each}
    </ol>
  </div>
{/if}
