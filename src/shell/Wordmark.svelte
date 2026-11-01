<script lang="ts">
  import Mark from './Mark.svelte';

  let { size = 16 }: { size?: number } = $props();
</script>

<span class="inline-flex items-center gap-[0.45em] font-semibold tracking-[-0.01em] text-ink" style:font-size="{size}px">
  <Mark size={Math.round(size * 1.05)} />
  <span>Ponds</span>
</span>
