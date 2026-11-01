<script lang="ts">
  // A 1–2px line. `value` 0–100; `null` shows an indeterminate sweep.
  let {
    value,
    label,
    thickness = 2,
  }: { value: number | null; label: string; thickness?: number } = $props();
</script>

<div
  class="relative w-full overflow-hidden bg-rule"
  style:height="{thickness}px"
  role="progressbar"
  aria-label={label}
  aria-valuemin={0}
  aria-valuemax={100}
  aria-valuenow={value ?? undefined}
>
  {#if value === null}
    <div class="sweep absolute inset-y-0 w-1/3 bg-ink"></div>
  {:else}
    <div class="absolute inset-y-0 left-0 bg-ink transition-[width] duration-300 ease-out" style:width="{value}%"></div>
  {/if}
</div>

<style>
  .sweep {
    animation: sweep 1.4s ease-in-out infinite;
  }
  @keyframes sweep {
    from {
      left: -33%;
    }
    to {
      left: 100%;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .sweep {
      animation: none;
      left: 0;
      width: 100%;
      opacity: 0.35;
    }
  }
</style>
