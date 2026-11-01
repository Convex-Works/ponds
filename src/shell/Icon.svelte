<script lang="ts">
  // The few line icons the shell needs, drawn on a 16px grid at 1.25px stroke.
  type Name = 'settings' | 'library' | 'check' | 'select' | 'page';
  let { name, size = 16 }: { name: Name; size?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 16 16"
  fill="none"
  stroke="currentColor"
  stroke-width="1.25"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false"
>
  {#if name === 'settings'}
    <path d="M2 4.5h3.5M9.5 4.5H14M2 11.5h7.5M13.5 11.5h.5" />
    <circle cx="7.5" cy="4.5" r="1.75" />
    <circle cx="11.5" cy="11.5" r="1.75" />
  {:else if name === 'library'}
    <rect x="2" y="2" width="5" height="7" />
    <rect x="9" y="2" width="5" height="4" />
    <rect x="2" y="11" width="5" height="3" />
    <rect x="9" y="8" width="5" height="6" />
  {:else if name === 'check'}
    <path d="m3 8.5 3 3 7-7" />
  {:else if name === 'select'}
    <path d="M2.5 5V2.5H5M11 2.5h2.5V5M13.5 11v2.5H11M5 13.5H2.5V11" />
    <path d="m6.5 6.5 5 2-2 .75-.75 2z" fill="currentColor" />
  {:else if name === 'page'}
    <rect x="2.5" y="2.5" width="11" height="11" />
    <path d="M2.5 5.5h11" />
  {/if}
</svg>
