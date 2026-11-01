<script lang="ts">
  import type { Snippet } from 'svelte';

  // A titled row on the onboarding and settings pages: title on the left,
  // content on the right, a thin rule above. Stacks on narrow windows.
  let { title, id, children }: { title: string; id?: string; children: Snippet } = $props();
</script>

<section {id} class="grid gap-x-10 gap-y-3 border-t border-rule py-7 md:grid-cols-[180px_minmax(0,1fr)]">
  <h2 class="text-[14px] font-medium text-ink">{title}</h2>
  <div class="min-w-0 text-[14px] leading-[1.55] text-muted">
    {@render children()}
  </div>
</section>
