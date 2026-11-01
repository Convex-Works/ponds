<script lang="ts">
  import { library } from './library.svelte';
  import { isPlain, isTyping } from './keys';
  import { route } from './route.svelte';

  let input: HTMLInputElement;
  let focused = $state(false);

  function onInput(event: Event) {
    const text = (event.currentTarget as HTMLInputElement).value;
    library.setQuery(text);
    if (text.trim()) route.home();
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (library.query) library.clearQuery();
    else input.blur();
  }

  function onWindowKeydown(event: KeyboardEvent) {
    if (event.key === '/' && isPlain(event) && !isTyping(event)) {
      event.preventDefault();
      input.focus();
      input.select();
    }
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

<label class="relative block w-full">
  <span class="sr-only">Search your library</span>
  <input
    bind:this={input}
    type="search"
    value={library.query}
    oninput={onInput}
    onkeydown={onKeydown}
    onfocus={() => (focused = true)}
    onblur={() => (focused = false)}
    placeholder="Search …"
    autocomplete="off"
    spellcheck="false"
    class="search h-8 w-full rounded-card border border-transparent bg-surface pr-8 pl-3 text-sm text-ink placeholder:text-faint focus:border-rule focus:bg-canvas focus-visible:outline-none"
  />
  {#if !focused && !library.query}
    <kbd
      class="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded-card border border-rule px-1.5 font-sans text-xxs leading-4 text-faint"
      aria-hidden="true">/</kbd
    >
  {/if}
</label>

<style>
  /* The field's own clear button would compete with Esc; one way to clear is enough. */
  .search::-webkit-search-cancel-button {
    appearance: none;
  }
</style>
