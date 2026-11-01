<script lang="ts">
  import type { FormattedShortcut } from './format';

  // Renders a shortcut as key caps. `lit` shows the keys pressed.
  let {
    shortcut,
    size = 'md',
    lit = false,
    unset = 'Not set',
  }: { shortcut: FormattedShortcut | null | undefined; size?: 'sm' | 'md' | 'lg'; lit?: boolean; unset?: string } =
    $props();
</script>

{#if shortcut}
  <kbd class="inline-flex items-center gap-[3px] font-sans" aria-label={shortcut.text}>
    {#each shortcut.keys as key, i (i)}
      <span
        aria-hidden="true"
        class={[
          'inline-flex items-center justify-center rounded-[3px] border leading-none transition-colors duration-150',
          size === 'sm' && 'h-[18px] min-w-[18px] px-1 text-[11px]',
          size === 'md' && 'h-[22px] min-w-[22px] px-1.5 text-[12px]',
          size === 'lg' && 'h-9 min-w-9 px-2.5 text-[17px]',
          lit ? 'border-ink bg-ink text-canvas' : 'border-rule bg-canvas text-ink',
        ]}>{key}</span
      >
    {/each}
  </kbd>
{:else if shortcut === null}
  <span class="text-faint">{unset}</span>
{/if}
