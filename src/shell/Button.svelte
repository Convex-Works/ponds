<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  type Props = HTMLButtonAttributes & {
    /** `primary`: solid ink. `secondary`: ruled outline. `quiet`: text only. */
    variant?: 'primary' | 'secondary' | 'quiet';
    size?: 'sm' | 'md' | 'lg';
    /** Stretch to the container's width. */
    block?: boolean;
    children: Snippet;
  };

  let { variant = 'secondary', size = 'md', block = false, class: className = '', children, ...rest }: Props = $props();
</script>

<button
  type="button"
  {...rest}
  class={[
    'inline-flex items-center justify-center gap-2 rounded-card whitespace-nowrap select-none',
    'transition-colors duration-100 disabled:cursor-default disabled:opacity-40',
    size === 'sm' && 'h-7 px-2.5 text-[12px]',
    size === 'md' && 'h-8 px-3 text-[13px]',
    size === 'lg' && 'h-10 px-4 text-[14px] font-medium',
    variant === 'primary' && 'bg-accent text-accent-ink hover:opacity-85',
    variant === 'secondary' && 'border border-rule text-ink hover:border-ink',
    variant === 'quiet' && 'px-1.5 text-muted hover:text-ink',
    block && 'w-full',
    className,
  ]}
>
  {@render children()}
</button>
