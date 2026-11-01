<script lang="ts">
  import { tick } from 'svelte';

  let { note, onsave }: { note: string; onsave: (note: string) => Promise<void> } = $props();

  let editing = $state(false);
  let draft = $state('');
  let saving = $state(false);
  let failed = $state(false);
  let field = $state<HTMLTextAreaElement>();
  let opener = $state<HTMLButtonElement>();

  async function start() {
    draft = note;
    failed = false;
    editing = true;
    await tick();
    field?.focus();
    field?.setSelectionRange(draft.length, draft.length);
  }

  async function finish(save: boolean) {
    if (!editing || saving) return;
    const next = draft.trim();
    if (save && next !== note.trim()) {
      saving = true;
      try {
        await onsave(next);
      } catch (error) {
        console.error('[ponds] saving the note failed', error);
        failed = true;
      } finally {
        saving = false;
      }
    }
    editing = false;
    await tick();
    if (document.activeElement === document.body) opener?.focus();
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void finish(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      void finish(false);
    }
  }
</script>

{#if editing}
  <label class="block">
    <span class="sr-only">Note</span>
    <textarea
      bind:this={field}
      bind:value={draft}
      onkeydown={onKeydown}
      onblur={() => finish(true)}
      disabled={saving}
      rows="1"
      placeholder="Add a note"
      class="note-field -mx-2 block w-[calc(100%+1rem)] resize-none rounded-card border border-rule bg-canvas px-2 py-1 text-lg leading-snug text-ink placeholder:text-faint focus-visible:border-ink focus-visible:outline-none"
    ></textarea>
  </label>
  <p class="mt-1.5 text-xxs text-faint">Enter saves, Shift + Enter adds a line, Esc cancels</p>
{:else}
  <button
    bind:this={opener}
    type="button"
    onclick={start}
    class="-mx-2 block w-[calc(100%+1rem)] rounded-card border border-transparent px-2 py-1 text-left text-lg leading-snug hover:border-rule {note
      ? 'text-ink'
      : 'text-faint'}"
    aria-label={note ? `Note: ${note}. Edit note` : 'Add a note'}
  >
    <span class="whitespace-pre-line">{note || 'Add a note'}</span>
  </button>
  {#if failed}
    <p class="mt-1.5 text-xxs text-danger" role="alert">The note wasn’t saved. Try again.</p>
  {/if}
{/if}

<style>
  .note-field {
    field-sizing: content;
    min-height: 2.25rem;
  }
</style>
