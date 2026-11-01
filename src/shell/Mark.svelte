<script lang="ts">
  // The Ponds mark (same drawing as assets/icon.svg), in the current theme's ink.
  let { size = 16, class: className = '' }: { size?: number; class?: string } = $props();
</script>

<svg
  class={className}
  width={size}
  height={size}
  viewBox="0 0 128 128"
  aria-hidden="true"
  focusable="false"
>
  <rect width="128" height="128" rx="28" fill="var(--color-ink)" />
  <ellipse cx="64" cy="72" rx="48" ry="26" fill="var(--color-canvas)" />
  <ellipse cx="64" cy="65" rx="29" ry="14" fill="var(--color-ink)" />
</svg>
