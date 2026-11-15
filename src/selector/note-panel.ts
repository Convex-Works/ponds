// The small panel shown after "Save Image to Ponds" and "Save Video to
// Ponds": it confirms the save and offers an optional note. Plain DOM in a
// closed shadow root, styled like the selector's composer.
//
// - The note field has focus, so typing goes straight in. Enter saves the
//   note, Esc closes, Shift+Enter adds a line.
// - Untouched, it leaves after a few seconds. Typing or hovering keeps it.
// - Clicking elsewhere closes it, keeping anything typed.
// - Keys typed into it never reach the page's own shortcuts.

import { request } from '@/shared/messages';
import type { Rect } from '@/shared/types';
import { adopt } from './selector';
import { HOST_STYLE, SHADOW_CSS } from './styles';

const IDLE_MS = 6000;
const FLASH_MS = 700;
const WIDTH = 300;
const GAP = 10;

const PANEL_CSS = `
.panel{width:${WIDTH}px;transition:opacity .15s}
.panel.away{opacity:0}
.head{display:flex;align-items:center;gap:10px;margin-bottom:8px;font-size:12px}
.head b{font-weight:600;flex:1}
.head button{all:unset;cursor:pointer;color:#777;font-size:11px;text-decoration:underline;text-underline-offset:2px}
.head button:hover{color:#111}
.head button:focus-visible{outline:1px solid #111;outline-offset:2px}
.head .x{text-decoration:none;font-size:14px;line-height:1;padding:0 2px}
.flash{border-color:#111;transition:opacity .4s}
.flash.away{opacity:0}
`;

export interface NotePanel {
  /** Shows the panel while `clipId` is still being saved (a video downloading); a note can be typed already. */
  saving(clipId: string): void;
  /** Shows the saved state for `clipId`, or an error. */
  saved(clipId: string): void;
  failed(message: string): void;
  destroy(): void;
}

/**
 * Puts the panel next to `rect` (the image or video on screen), or bottom
 * centre when there is none. `warning` is a quiet line shown under the note.
 */
export function showNotePanel(rect: Rect | null, media: { kind: 'image' | 'video'; warning?: string }, onGone: () => void): NotePanel {
  const host = document.createElement('ponds-note');
  host.style.cssText = HOST_STYLE;
  const root = host.attachShadow({ mode: 'closed' });
  adopt(root, SHADOW_CSS + PANEL_CSS);

  const layer = el('div', 'layer');
  const flash = el('div', 'hl flash');
  const panel = el('div', 'composer panel');
  const head = el('div', 'head');
  const title = el('b');
  title.textContent = 'Saved to Ponds';
  const open = button('Open library');
  const close = button('×', 'x');
  close.setAttribute('aria-label', 'Close');
  head.append(title, open, close);
  const note = document.createElement('textarea');
  note.rows = 1;
  note.placeholder = 'Add a note (optional)';
  note.setAttribute('aria-label', 'Note');
  const meta = el('div', 'meta');
  const what = el('span', 'what');
  what.textContent = 'Saving…';
  const keys = el('span', 'keys');
  keys.textContent = '↵ save · esc';
  meta.append(what, keys);
  const warn = el('div', 'warn');
  warn.textContent = media.warning ?? '';
  warn.hidden = !media.warning;
  const err = el('div', 'err');
  err.hidden = true;
  panel.append(head, note, meta, warn, err);
  layer.append(flash, panel);
  root.append(layer);
  panel.hidden = true;

  (document.documentElement ?? document.body).append(host);
  try {
    host.popover = 'manual'; // in the top layer, above the page's own dialogs
    host.showPopover();
  } catch {
    // The z-index has to do.
  }

  let clipId: string | undefined;
  let gone = false;
  let engaged = false;
  let sending = false;
  /** A save still running: clicking elsewhere mustn't hide how it ends. */
  let pending = false;
  let idleTimer = 0;

  // Nothing shows until the save answers: the background may still be taking its screenshot.
  flash.hidden = true;

  /** Outlines the saved image for a moment, to confirm which one it was. */
  function flashImage() {
    if (!rect) return;
    place(flash, rect.x, rect.y);
    flash.style.width = `${rect.width}px`;
    flash.style.height = `${rect.height}px`;
    flash.hidden = false;
    setTimeout(() => flash.classList.add('away'), FLASH_MS);
  }

  // ── Listeners ──
  const controller = new AbortController();
  const capture = { capture: true, signal: controller.signal };
  const fromUs = (event: Event) => event.composedPath().includes(host);
  window.addEventListener('keydown', onKey, capture);
  for (const type of ['keyup', 'keypress'] as const) {
    window.addEventListener(type, (event) => {
      if (fromUs(event)) event.stopImmediatePropagation();
    }, capture);
  }
  // A page's focus trap (a modal) would take focus back from the note field.
  window.addEventListener('focusin', (event) => {
    if (fromUs(event)) event.stopImmediatePropagation();
  }, capture);
  window.addEventListener('pointerdown', (event) => {
    if (!fromUs(event) && !pending) void finish();
  }, capture);
  window.addEventListener('pagehide', () => destroy(), capture);
  note.addEventListener('input', () => {
    engaged = true;
    clearTimeout(idleTimer);
    note.style.height = 'auto';
    note.style.height = `${note.scrollHeight}px`;
  });
  panel.addEventListener('pointerenter', () => {
    engaged = true;
    clearTimeout(idleTimer);
  });
  open.addEventListener('click', () => {
    void request('library/open', { to: 'background', ...(clipId ? { clipId } : {}) }).catch(() => {});
    void finish();
  });
  close.addEventListener('click', () => void finish());

  function onKey(event: KeyboardEvent) {
    if (!fromUs(event)) return;
    // Handled here, before the page sees it; the text still goes into the field.
    event.stopImmediatePropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      destroy();
    } else if (event.key === 'Enter' && !event.shiftKey && root.activeElement === note) {
      event.preventDefault();
      void finish();
    }
  }

  /** Saves the note if there is one, then leaves. */
  async function finish() {
    if (gone || sending) return;
    const text = note.value.trim();
    if (!text || !clipId) return destroy();
    sending = true;
    what.textContent = 'Saving note…';
    let ok = false;
    try {
      ok = await request('clip/note', { to: 'background', id: clipId, note: text });
    } catch {
      ok = false;
    }
    sending = false;
    if (gone) return;
    if (!ok) {
      err.textContent = "The note wasn't saved. Try again.";
      err.hidden = false;
      return;
    }
    what.textContent = 'Note saved';
    panel.classList.add('away');
    setTimeout(destroy, 400);
  }

  function show() {
    panel.hidden = false;
    const width = WIDTH;
    const height = panel.offsetHeight || 96;
    let x: number;
    let y: number;
    if (rect) {
      x = clamp(rect.x + rect.width - width, GAP, innerWidth - width - GAP);
      const below = rect.y + rect.height + GAP;
      const above = rect.y - height - GAP;
      // Below the image, else above it, else inside its bottom edge.
      y = below + height <= innerHeight - GAP ? below : above >= GAP ? above : innerHeight - height - GAP * 2;
    } else {
      x = (innerWidth - width) / 2;
      y = innerHeight - height - GAP * 3;
    }
    place(panel, x, y);
    note.focus({ preventScroll: true });
  }

  function idle() {
    clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => {
      if (!engaged && !note.value.trim()) destroy();
    }, IDLE_MS);
  }

  function destroy() {
    if (gone) return;
    gone = true;
    controller.abort();
    clearTimeout(idleTimer);
    try {
      host.hidePopover();
    } catch {
      // Not shown as a popover.
    }
    host.remove();
    onGone();
  }

  /** The first answer shows the panel; a later one only updates it, so typing isn't interrupted. */
  function reveal(id: string) {
    const first = clipId === undefined;
    clipId = id;
    if (!first) return;
    flashImage();
    what.textContent = location.hostname.replace(/^www\./, '') || 'Saved';
    show();
  }

  return {
    saving(id) {
      if (gone) return;
      title.textContent = `Saving ${media.kind}…`;
      pending = true;
      reveal(id);
    },
    saved(id) {
      if (gone) return;
      title.textContent = 'Saved to Ponds';
      pending = false;
      reveal(id);
      idle();
    },
    failed(message) {
      if (gone) return;
      title.textContent = `Couldn't save this ${media.kind}`;
      pending = false;
      note.hidden = warn.hidden = true;
      keys.textContent = 'esc';
      what.textContent = '';
      err.textContent = message;
      err.hidden = false;
      open.hidden = true;
      show();
      idle();
    },
    destroy,
  };
}

function el(tag: string, className = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function button(label: string, className = '') {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  if (className) node.className = className;
  return node;
}

function place(node: HTMLElement, x: number, y: number) {
  node.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));
