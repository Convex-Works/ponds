// Once the pixels are captured, typing can start immediately. A submitted
// comment waits for storage, and only a confirmed save earns a checkmark.

import { request, type SaveResult } from '@/shared/messages';
import { adopt, adoptPage, BACKDROP_CSS, BASE_CSS, HOST_STYLE } from './styles';

declare global {
  interface Window {
    __pondsNotePanel?: { destroy(): void };
  }
}

const CSS = `
.panel{position:fixed;top:18px;right:18px;width:min(328px,100vw - 36px);
  pointer-events:auto;cursor:default;background:#fff;color:#161616;padding:13px 14px;
  border-radius:16px;box-shadow:0 0 0 1px #00000014,0 3px 8px #0001,0 14px 44px #0002;
  transform-origin:top right;animation:arrive .3s cubic-bezier(.2,.85,.25,1.15)}
.head,.field{display:flex;align-items:center;gap:9px}
.head{font-size:13px;font-weight:550;line-height:20px}
.head b{font-weight:550;flex:1}
.check{display:grid;place-items:center;width:18px;height:18px;background:#171717;color:white;border-radius:50%}
.check.loading{background:none;border:2px solid #dedede;border-top-color:#171717;animation:spin .72s linear infinite}
@keyframes spin{to{transform:rotate(1turn)}}
.check:not(.loading):after{content:'';width:8px;height:4px;border:solid currentColor;border-width:0 0 1.6px 1.6px;
  transform:translateY(-1px) rotate(-45deg);animation:tick .25s .08s backwards}
button{color:#777;font-size:12px}
button:hover{color:#111}
.close{font-size:19px;width:20px;line-height:20px;font-weight:400}
.field{margin-top:11px;padding:8px 8px 8px 11px;background:#f6f6f6;border-radius:10px;
  box-shadow:inset 0 0 0 1px #00000009;transition:box-shadow .16s}
.field:focus-within{box-shadow:inset 0 0 0 1px #0002}
textarea{all:unset;display:block;cursor:text;flex:1;min-width:0;max-height:min(140px,40vh);
  overflow-y:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:13px/20px system-ui,sans-serif}
textarea::placeholder{color:#777}
.send{align-self:flex-end;width:23px;height:23px;border-radius:7px;background:#171717;color:#fff;font-size:15px;
  transition:background .16s,color .16s}
.send:hover{background:#444;color:white}
.send:disabled{background:transparent;color:#909090;cursor:default}
.error{margin-top:8px;color:#b42318;overflow-wrap:anywhere}
.away{pointer-events:none;animation:leave .16s ease-in both}
@keyframes arrive{from{opacity:0;transform:translateY(-12px) scale(.96)}}
@keyframes tick{from{opacity:0;transform:translateY(-1px) rotate(-45deg) scale(.3)}}
@keyframes leave{to{opacity:0;transform:translateY(-6px) scale(.98)}}
`;

export async function confirmSave(started: SaveResult, video = false) {
  if (!started.ok) return void showNotePanel(started);
  const update = showNotePanel('saving');
  const result = await request('clip/saving', { to: 'background', id: started.id }).catch(() => undefined);
  if (!result) return update({ ok: false, error: 'Couldn’t confirm the save. Check your library.' });
  update(!result.ok && video ? { ok: false, error: `${result.error} Select the area and press Record instead.` } : result);
}

export function showNotePanel(result: SaveResult | 'saving') {
  window.__pondsNotePanel?.destroy();
  const host = document.createElement('ponds-note');
  host.style.cssText = HOST_STYLE;
  const root = host.attachShadow({ mode: 'closed' });
  adopt(root, BASE_CSS + CSS);
  const panel = document.createElement('div');
  panel.className = 'layer panel';
  const head = document.createElement('div');
  head.className = 'head';
  const check = document.createElement('span');
  check.className = 'check';
  const title = document.createElement('b');
  title.setAttribute('role', 'status');
  const open = button('Open', 'Open in library');
  const close = button('×', 'Close');
  close.className = 'close';
  head.append(check, title, open, close);
  const field = document.createElement('div');
  field.className = 'field';
  const note = document.createElement('textarea');
  note.rows = 1;
  note.placeholder = 'Add a comment';
  note.setAttribute('aria-label', note.placeholder);
  const send = button('↵', 'Save comment');
  send.className = 'send';
  send.disabled = true;
  field.append(note, send);
  const error = document.createElement('div');
  error.className = 'error';
  error.setAttribute('role', 'alert');
  panel.append(head, field, error);
  root.append(panel);
  const previous = document.activeElement;
  document.documentElement.append(host);
  const removeBackdrop = adoptPage(BACKDROP_CSS);
  try {
    host.popover = 'manual';
    host.showPopover();
  } catch {
    // The z-index has to do.
  }

  const controller = new AbortController();
  const capture = { capture: true, signal: controller.signal };
  const fromUs = (event: Event) => event.composedPath().includes(host);
  let timer = 0;
  let clipId: string | undefined;
  const confirmation = Promise.withResolvers<SaveResult>();
  const handle = { destroy };
  window.__pondsNotePanel = handle;

  function destroy() {
    clearTimeout(timer);
    controller.abort();
    removeBackdrop();
    if (window.__pondsNotePanel === handle) delete window.__pondsNotePanel;
    const restore = document.activeElement === host;
    host.remove();
    if (restore && previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
  }

  function dismiss() {
    if (controller.signal.aborted) return;
    controller.abort();
    clearTimeout(timer);
    panel.classList.add('away');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) destroy();
    else timer = window.setTimeout(destroy, 165);
  }

  async function finish() {
    if (controller.signal.aborted) return;
    if (note.readOnly) return dismiss();
    const text = note.value.trim();
    if (!text) return dismiss();
    note.readOnly = send.disabled = true;
    clearTimeout(timer);
    const stored = await confirmation.promise;
    if (!stored.ok) return;
    const ok = await request('clip/note', { to: 'background', id: stored.id, note: text }).catch(() => false);
    if (ok) return dismiss();
    note.readOnly = send.disabled = false;
    error.textContent = 'Couldn’t save your comment. Press Enter to retry.';
    error.hidden = false;
  }

  function idle() {
    if (controller.signal.aborted) return;
    clearTimeout(timer);
    if (!note.value && result !== 'saving' && !panel.matches(':hover')) timer = window.setTimeout(dismiss, 6000);
  }

  for (const type of ['input', 'beforeinput', 'paste', 'copy', 'cut', 'pointerdown', 'pointerup', 'click', 'mousedown', 'mouseup']) {
    host.addEventListener(type, (event) => event.stopPropagation());
  }
  window.addEventListener('keydown', (event) => {
    if (!fromUs(event) && (event.key !== 'Escape' || clipId)) return;
    event.stopImmediatePropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      swallowEscapeUp();
      dismiss();
    } else if (event.key === 'Enter' && !event.shiftKey && root.activeElement === note) {
      event.preventDefault();
      void finish();
    }
  }, capture);
  for (const type of ['keyup', 'keypress', 'focusin'] as const) {
    window.addEventListener(type, (event) => {
      if (fromUs(event)) event.stopImmediatePropagation();
    }, capture);
  }
  window.addEventListener('pointerdown', (event) => {
    if (!fromUs(event) && !note.readOnly && (result !== 'saving' || note.value.trim())) void finish();
  }, capture);
  window.addEventListener('pagehide', destroy, capture);
  note.addEventListener('input', () => {
    clearTimeout(timer);
    send.disabled = !note.value.trim();
    note.style.height = 'auto';
    note.style.height = `${note.scrollHeight}px`;
  });
  panel.addEventListener('pointerenter', () => clearTimeout(timer));
  panel.addEventListener('pointerleave', idle);
  open.onclick = () => {
    void request('library/open', { to: 'background', clipId }).catch(() => {});
    void finish();
  };
  close.onclick = send.onclick = () => void finish();

  function update(next: typeof result) {
    if (next !== 'saving') confirmation.resolve(next);
    if (controller.signal.aborted) return;
    result = next;
    const saving = next === 'saving';
    const stored = !saving && next.ok;
    title.textContent = saving ? 'Saving…' : stored ? 'Stored to Ponds' : 'Couldn’t save clip';
    check.classList.toggle('loading', saving);
    check.hidden = !saving && !stored;
    error.hidden = saving || stored;
    field.hidden = !saving && !stored && !note.value;
    open.hidden = !stored;
    if (!saving && !next.ok) {
      error.textContent = next.error;
      note.readOnly = send.disabled = true;
    }
    if (stored) clipId = next.id;
    idle();
  }
  update(result);
  if (!field.hidden) note.focus({ preventScroll: true });
  return update;
}

function button(label: string, title: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.title = title;
  button.setAttribute('aria-label', title);
  return button;
}

/** An Escape that closed the overlay lets go after we are gone; the page shouldn't act on it. */
export function swallowEscapeUp() {
  const swallow = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopImmediatePropagation();
    window.removeEventListener('keyup', swallow, true);
  };
  window.addEventListener('keyup', swallow, true);
  setTimeout(() => window.removeEventListener('keyup', swallow, true), 1000);
}
