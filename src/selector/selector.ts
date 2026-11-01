// Selection mode: highlight on hover, click to pick an element, drag for a
// rectangle, then a small composer for the note. Plain DOM, one host element
// with a closed shadow root, no framework.
//
// Event handling follows visual-comments (MIT, Convex Works): the overlay
// takes no pointer events, so the wheel scrolls the page as usual, and
// capture-phase listeners on the window keep presses and clicks from
// reaching the page while selection mode is on.

import { request, type SaveResult } from '@/shared/messages';
import type { Anchor, ElementContext, Rect } from '@/shared/types';
import { elementAnchor, elementContext, regionContext } from './context';
import { BACKDROP_CSS, HOST_STYLE, PAGE_CSS, SHADOW_CSS } from './styles';
import { elementBox, remeasure, targetAt, targetOf, widen, type Target } from './target';

/** Movement beyond this, in CSS pixels, turns a press into a drag. */
const DRAG = 4;
/** Wheel distance (px) per widen/narrow step with Alt held. */
const WHEEL_STEP = 40;
const TOAST_MS = 3200;

type Mode = 'selecting' | 'dragging' | 'composing' | 'saving' | 'done';

type Picked =
  | { kind: 'element'; target: Target; inner: Target[] }
  /** In document coordinates (viewport + window scroll), so it stays on the page when it scrolls. */
  | { kind: 'region'; rect: Rect };

interface Press {
  x: number;
  y: number;
  scrollX: number;
  scrollY: number;
}

export interface Selector {
  /** Whether selection mode is on (not just the "Saved" toast). */
  readonly active: boolean;
  destroy(): void;
}

export function startSelector(onGone: () => void): Selector {
  // ── DOM ────────────────────────────────────────────────────────────────
  const host = document.createElement('ponds-selector');
  host.style.cssText = HOST_STYLE;
  const root = host.attachShadow({ mode: 'closed' });
  adopt(root, SHADOW_CSS);

  const layer = div('layer');
  const hl = div('hl');
  const tag = div('tag');
  const box = div('box');
  const size = div('size');
  const bar = div('bar');
  const composer = div('composer');
  const note = document.createElement('textarea');
  note.rows = 1;
  note.placeholder = 'Add a note (optional)';
  note.setAttribute('aria-label', 'Note');
  note.spellcheck = true;
  const meta = div('meta');
  const what = span('what');
  const keys = span('keys');
  meta.append(what, keys);
  const err = div('err');
  composer.append(note, meta, err);
  layer.append(box, hl, tag, size, composer, bar);
  root.append(layer);
  for (const el of [hl, tag, box, size, composer, err]) el.hidden = true;
  setBar('selecting');

  (document.documentElement ?? document.body).append(host);
  try {
    // In the top layer, above the page's own dialogs and popovers.
    host.popover = 'manual';
    host.showPopover();
  } catch {
    // Popover unsupported or blocked; the z-index has to do.
  }
  const backdropSheet = adoptPage(BACKDROP_CSS);
  let pageSheet: (() => void) | undefined;

  // ── State ──────────────────────────────────────────────────────────────
  let mode: Mode = 'selecting';
  let pointer: { x: number; y: number } | undefined;
  let press: Press | undefined;
  /** What the pointer hovers: the base target and, after ↑, the wider ones. */
  let hover: Target | undefined;
  let hoverBase: Element | undefined;
  let hoverInner: Target[] = [];
  let picked: Picked | undefined;
  let composerSize = { width: 300, height: 72 };
  let wheelSum = 0;
  /** Alt was used for a step: its keyup mustn't reach the browser (on Windows it focuses the menu). */
  let altUsed = false;
  let wheelTimer = 0;
  let frame = 0;
  let toastTimer = 0;
  let gone = false;

  const skip = (element: Element) => element === host;
  const frames = () => [
    ...document.getElementsByTagName('iframe'),
    ...document.getElementsByTagName('embed'),
    ...document.getElementsByTagName('object'),
  ];
  const fromUs = (event: Event) => event.composedPath().includes(host);

  // ── Listeners ──────────────────────────────────────────────────────────
  const controller = new AbortController();
  const { signal } = controller;
  const capture = { capture: true, signal };
  const on = <K extends keyof WindowEventMap>(type: K, listener: (event: WindowEventMap[K]) => void, options: AddEventListenerOptions = capture) =>
    window.addEventListener(type, listener as EventListener, options);

  on('pointermove', onPointerMove, { capture: true, passive: true, signal });
  on('pointerdown', onPointerDown);
  on('pointerup', onPointerUp);
  on('mousedown', block);
  on('mouseup', block);
  on('click', block);
  on('dblclick', block);
  on('auxclick', block);
  on('contextmenu', block);
  on('selectstart', block);
  on('dragstart', block);
  on('wheel', onWheel, { capture: true, passive: false, signal });
  on('keydown', onKeyDown);
  on('keyup', onKeyUp);
  // A page's focus trap (a modal) would take focus back from the composer.
  on('focusin', (event) => {
    if (fromUs(event)) event.stopImmediatePropagation();
  });
  on('resize', schedule, { passive: true, signal });
  on('blur', () => {
    if (mode === 'dragging') {
      press = undefined;
      mode = picked ? 'composing' : 'selecting';
      schedule();
    }
  }, { signal });
  on('pagehide', () => destroy(), { signal });
  document.addEventListener('scroll', schedule, { capture: true, passive: true, signal });
  document.documentElement.addEventListener('pointerleave', () => {
    pointer = undefined;
    if (mode === 'selecting') {
      hover = hoverBase = undefined;
      hoverInner = [];
    }
    schedule();
  }, { signal });

  // What happens in our UI is not the page's: its key shortcuts and click handlers don't see it.
  for (const type of [
    'keydown', 'keyup', 'keypress', 'input', 'beforeinput', 'compositionstart', 'compositionupdate', 'compositionend',
    'paste', 'copy', 'cut', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu',
    'focusin', 'focusout', 'wheel', 'touchstart', 'touchend',
  ]) {
    host.addEventListener(type, (event) => event.stopPropagation());
  }

  note.addEventListener('keydown', onComposerKey);
  note.addEventListener('input', () => {
    err.hidden = true;
    fitNote();
  });

  // ── First highlight, before the pointer has moved ──────────────────────
  const hovered = document.querySelectorAll(':hover');
  const under = hovered[hovered.length - 1];
  if (under && under !== host) {
    hover = targetOf(under, skip);
    hoverBase = hover?.element;
  }
  draw();
  // The page-wide cursor rule restyles every element: after the first paint.
  requestAnimationFrame(() => {
    if (!gone && mode !== 'done') pageSheet = adoptPage(PAGE_CSS);
  });

  // ── Pointer ────────────────────────────────────────────────────────────
  function onPointerMove(event: PointerEvent) {
    if (fromUs(event)) {
      if (mode === 'selecting') pointer = undefined;
      schedule();
      return;
    }
    pointer = { x: event.clientX, y: event.clientY };
    if (press) {
      if (event.buttons === 0) return finishPress();
      if (mode !== 'dragging' && Math.hypot(pointer.x - press.x, pointer.y - press.y) > DRAG) mode = 'dragging';
    }
    schedule();
  }

  function onPointerDown(event: PointerEvent) {
    if (fromUs(event) || mode === 'saving' || mode === 'done') return;
    // Not prevented: that would only stop the compatibility mouse events,
    // whose own default (focus, text selection) is stopped on mousedown.
    event.stopImmediatePropagation();
    if (event.button !== 0) return;
    pointer = { x: event.clientX, y: event.clientY };
    press = { ...pointer, scrollX, scrollY };
  }

  function onPointerUp(event: PointerEvent) {
    if (fromUs(event)) return;
    event.stopImmediatePropagation();
    if (!press || event.button !== 0) return;
    pointer = { x: event.clientX, y: event.clientY };
    finishPress();
  }

  function finishPress() {
    const start = press;
    press = undefined;
    if (!start || !pointer) return;
    const dragged = mode === 'dragging';
    if (dragged) {
      const rect = dragRect(start);
      if (rect.width >= 4 && rect.height >= 4) return compose({ kind: 'region', rect: toDocument(rect) });
      mode = picked ? 'composing' : 'selecting';
      return schedule();
    }
    // A click: pick what is under the pointer now (keeping a widened hover).
    aim();
    if (hover) compose({ kind: 'element', target: hover, inner: hoverInner });
  }

  /** Presses and clicks on the page don't reach it while selecting. */
  function block(event: Event) {
    if (fromUs(event) || mode === 'done') return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function onWheel(event: WheelEvent) {
    // A plain wheel scrolls the page (and the composer) as usual.
    if (!event.altKey || mode === 'saving' || mode === 'done' || mode === 'dragging') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
    // Some platforms turn Alt+wheel into horizontal scrolling.
    const delta = (Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX) * unit;
    clearTimeout(wheelTimer);
    wheelTimer = window.setTimeout(() => (wheelSum = 0), 250);
    wheelSum += delta;
    if (Math.abs(wheelSum) < WHEEL_STEP) return;
    const wider = wheelSum < 0;
    wheelSum = 0;
    altUsed = true;
    step(wider);
  }

  // ── Keys ───────────────────────────────────────────────────────────────
  function onKeyDown(event: KeyboardEvent) {
    if (fromUs(event) || mode === 'saving' || mode === 'done') return;
    if (event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') {
      stop(event);
      if (mode === 'dragging') {
        press = undefined;
        mode = picked ? 'composing' : 'selecting';
        schedule();
      } else if (mode === 'composing') back();
      else destroy(true);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      if (mode === 'composing' && !event.altKey) return;
      stop(event);
      altUsed ||= event.altKey;
      step(event.key === 'ArrowUp');
    } else if (mode === 'composing') {
      // Focus left the composer somehow; typing goes back to it.
      if (event.key.length === 1 || event.key === 'Enter') note.focus();
    }
  }

  function onKeyUp(event: KeyboardEvent) {
    if (mode === 'done') return;
    if (event.key === 'Alt' && altUsed) {
      altUsed = false;
      event.preventDefault();
      if (!fromUs(event)) event.stopImmediatePropagation();
      return;
    }
    if (fromUs(event)) return;
    if (event.key === 'Escape' || event.key === 'ArrowUp' || event.key === 'ArrowDown') stop(event);
  }

  function onComposerKey(event: KeyboardEvent) {
    if (mode !== 'composing') return;
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void save();
    } else if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      back();
    } else if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      altUsed = true;
      step(event.key === 'ArrowUp');
    }
  }

  // ── Widen / narrow ─────────────────────────────────────────────────────
  function step(wider: boolean) {
    if (mode === 'composing') {
      if (picked?.kind !== 'element') return;
      const next = wider ? widen(picked.target, skip) : picked.inner[picked.inner.length - 1];
      if (!next) return;
      picked = wider
        ? { kind: 'element', target: next, inner: [...picked.inner, picked.target] }
        : { kind: 'element', target: next, inner: picked.inner.slice(0, -1) };
      what.textContent = next.label;
    } else if (mode === 'selecting') {
      if (!hover) return;
      const next = wider ? widen(hover, skip) : hoverInner[hoverInner.length - 1];
      if (!next) return;
      if (wider) hoverInner = [...hoverInner, hover];
      else hoverInner = hoverInner.slice(0, -1);
      hover = next;
    }
    schedule();
  }

  // ── Selecting → composing → saving ─────────────────────────────────────
  function compose(next: Picked) {
    picked = next;
    mode = 'composing';
    what.textContent = next.kind === 'element' ? next.target.label : 'region';
    keys.textContent = next.kind === 'element' ? '⌥↑↓ · ↵ save · esc' : '↵ save · esc';
    err.hidden = true;
    composer.hidden = false;
    fitNote();
    draw();
    note.focus({ preventScroll: true });
  }

  function back() {
    picked = undefined;
    mode = 'selecting';
    note.value = '';
    err.hidden = true;
    composer.hidden = true;
    schedule();
  }

  async function save() {
    if (mode !== 'composing' || !picked) return;
    let kind: 'element' | 'region';
    let rect: Rect;
    let context: ElementContext;
    let anchor: Anchor | undefined;
    if (picked.kind === 'element') {
      const element = picked.target.element;
      if (!element.isConnected) return showError('That element is gone from the page. Pick it again.');
      kind = 'element';
      rect = elementBox(element);
      context = elementContext(element);
      anchor = elementAnchor(element);
    } else {
      kind = 'region';
      rect = toViewport(picked.rect);
      context = regionContext(rect, skip);
    }

    mode = 'saving';
    host.style.setProperty('visibility', 'hidden', 'important');
    await nextFrame();
    await nextFrame();
    let result: SaveResult | undefined;
    try {
      result = await request('capture/save', {
        to: 'background',
        kind,
        note: note.value,
        rect,
        viewport: { width: innerWidth, height: innerHeight },
        context,
        ...(anchor ? { anchor } : {}),
      });
    } catch (error) {
      result = {
        ok: false,
        error: /context invalidated/i.test(String(error)) ? 'Ponds was updated. Reload the page to clip.' : "Couldn't reach Ponds. Try again.",
      };
    }
    if (gone) return;
    host.style.cssText = HOST_STYLE;
    if (result?.ok) return saved(result.id);
    mode = 'composing';
    showError(result?.error ?? "Couldn't save. Try again.");
  }

  function showError(message: string) {
    err.textContent = message;
    err.hidden = false;
    measureComposer();
    draw();
    note.focus({ preventScroll: true });
  }

  /** Leaves selection mode, showing "Saved to Ponds" for a moment. */
  function saved(itemId: string) {
    mode = 'done';
    controller.abort();
    pageSheet?.();
    pageSheet = undefined;
    for (const el of [hl, tag, box, size, composer]) el.hidden = true;
    setBar('done', itemId);
    bar.classList.add('toast');
    toastTimer = window.setTimeout(() => destroy(), TOAST_MS);
    bar.addEventListener('pointerenter', () => clearTimeout(toastTimer));
    bar.addEventListener('pointerleave', () => {
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => destroy(), TOAST_MS / 2);
    });
  }

  // ── Drawing ────────────────────────────────────────────────────────────
  function schedule() {
    if (!frame && !gone) frame = requestAnimationFrame(() => {
      frame = 0;
      if (!gone) draw();
    });
  }

  /** Finds the target under the pointer, keeping the widened one while the pointer stays on the same element. */
  function aim() {
    if (!pointer) {
      if (hover) hover = remeasure(hover, skip);
      return;
    }
    const base = targetAt(pointer.x, pointer.y, skip, frames());
    if (!base) {
      hover = hoverBase = undefined;
      hoverInner = [];
    } else if (base.element !== hoverBase) {
      hover = base;
      hoverBase = base.element;
      hoverInner = [];
    } else if (hover) {
      hover = remeasure(hover, skip) ?? base;
    }
  }

  function draw() {
    if (gone) return;
    if (!host.isConnected) (document.documentElement ?? document.body).append(host);
    hl.hidden = tag.hidden = box.hidden = size.hidden = true;
    if (mode === 'selecting') {
      aim();
      if (hover) {
        outline(hl, hover.box, hover.radius, 2);
        label(hover.label, hover.box);
      }
    } else if (mode === 'dragging' && press && pointer) {
      const rect = dragRect(press);
      outline(box, rect, 0, 0);
      size.textContent = `${Math.round(rect.width)} × ${Math.round(rect.height)}`;
      size.hidden = false;
      const sw = size.offsetWidth;
      const below = rect.y + rect.height + 6;
      place(size, clamp(rect.x + rect.width - sw, 4, innerWidth - sw - 4), below + 20 > innerHeight ? rect.y + rect.height - 26 : below);
    } else if ((mode === 'composing' || mode === 'saving') && picked) {
      let rect: Rect;
      let radius = 0;
      if (picked.kind === 'element') {
        const now = remeasure(picked.target, skip);
        if (now) picked.target = now;
        rect = picked.target.box;
        radius = picked.target.radius;
      } else {
        rect = clip(toViewport(picked.rect));
      }
      outline(box, rect, radius, 0);
      placeComposer(rect);
    }
    composer.hidden = !(mode === 'composing' || mode === 'saving');
    // The hint steps aside when the pointer comes near it.
    bar.classList.toggle('away', mode !== 'done' && !!pointer && pointer.y > innerHeight - 64 && Math.abs(pointer.x - innerWidth / 2) < 260);
    bar.hidden = mode === 'dragging' || mode === 'composing' || mode === 'saving';
  }

  function outline(el: HTMLElement, rect: Rect, radius: number, grow: number) {
    el.hidden = false;
    el.style.transform = `translate(${rect.x - grow}px,${rect.y - grow}px)`;
    el.style.width = `${rect.width + grow * 2}px`;
    el.style.height = `${rect.height + grow * 2}px`;
    el.style.borderRadius = radius ? `${radius + grow}px` : '';
  }

  function label(text: string, rect: Rect) {
    tag.textContent = text;
    tag.hidden = false;
    const width = tag.offsetWidth;
    const above = rect.y - 22;
    const y = above >= 4 ? above : Math.min(rect.y + rect.height + 6, innerHeight - 22);
    place(tag, clamp(rect.x - 2, 4, innerWidth - width - 4), y);
  }

  function placeComposer(rect: Rect) {
    const { width, height } = composerSize;
    const gap = 10;
    let top = rect.y + rect.height + gap;
    if (top + height > innerHeight - 8) top = rect.y - height - gap;
    if (top < 8) top = Math.min(rect.y + rect.height, innerHeight) - height - gap;
    place(composer, clamp(rect.x, 8, innerWidth - width - 8), clamp(top, 8, innerHeight - height - 8));
  }

  function measureComposer() {
    composerSize = { width: composer.offsetWidth || 300, height: composer.offsetHeight || 72 };
  }

  function fitNote() {
    note.style.height = 'auto';
    note.style.height = `${Math.min(note.scrollHeight, 140)}px`;
    measureComposer();
    schedule();
  }

  function setBar(state: 'selecting' | 'done', itemId?: string) {
    bar.replaceChildren();
    if (state === 'selecting') {
      bar.append(text('b', 'Click'), text('span', 'to clip'), text('b', 'Drag'), text('span', 'for an area'),
        text('b', '↑ ↓'), text('span', 'wider / narrower'), text('b', 'Esc'), text('span', 'to exit'));
    } else {
      const open = document.createElement('button');
      open.type = 'button';
      open.textContent = 'Open library';
      open.addEventListener('click', () => {
        void request('library/open', { to: 'background', itemId }).catch(() => {});
        destroy();
      });
      bar.append(text('b', 'Saved to Ponds'), open);
    }
    bar.hidden = false;
  }

  // ── Geometry ───────────────────────────────────────────────────────────
  function dragRect(start: Press): Rect {
    const x0 = start.x + start.scrollX - scrollX;
    const y0 = start.y + start.scrollY - scrollY;
    const x1 = clamp(pointer!.x, 0, innerWidth);
    const y1 = clamp(pointer!.y, 0, innerHeight);
    return { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
  }

  // ── Teardown ───────────────────────────────────────────────────────────
  function destroy(escaped = false) {
    if (gone) return;
    gone = true;
    controller.abort();
    cancelAnimationFrame(frame);
    clearTimeout(toastTimer);
    clearTimeout(wheelTimer);
    pageSheet?.();
    backdropSheet();
    try {
      host.hidePopover();
    } catch {
      // Not shown as a popover.
    }
    host.remove();
    if (escaped) swallowEscapeUp();
    onGone();
  }

  return {
    get active() {
      return !gone && mode !== 'done';
    },
    destroy: () => destroy(),
  };
}

// ── Helpers ──────────────────────────────────────────────────────────────

function div(className: string) {
  const el = document.createElement('div');
  el.className = className;
  return el;
}

function span(className: string) {
  const el = document.createElement('span');
  el.className = className;
  return el;
}

function text(tagName: 'b' | 'span', content: string) {
  const el = document.createElement(tagName);
  el.textContent = content;
  return el;
}

function place(el: HTMLElement, x: number, y: number) {
  el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
}

function stop(event: Event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

const toDocument = (rect: Rect): Rect => ({ ...rect, x: rect.x + scrollX, y: rect.y + scrollY });
const toViewport = (rect: Rect): Rect => ({ ...rect, x: rect.x - scrollX, y: rect.y - scrollY });

/** The part of a rectangle inside the viewport. */
function clip(rect: Rect): Rect {
  const x = Math.max(rect.x, 0);
  const y = Math.max(rect.y, 0);
  return {
    x,
    y,
    width: Math.max(Math.min(rect.x + rect.width, innerWidth) - x, 0),
    height: Math.max(Math.min(rect.y + rect.height, innerHeight) - y, 0),
  };
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** Constructed sheets aren't subject to the page's CSP `style-src`; a <style> is the fallback. */
export function adopt(root: ShadowRoot, css: string) {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement('style');
    style.textContent = css;
    root.append(style);
  }
}

/** Adds a stylesheet to the page. Returns a function that removes it. */
function adoptPage(css: string): () => void {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
    };
  } catch {
    const style = document.createElement('style');
    style.textContent = css;
    (document.head ?? document.documentElement).append(style);
    return () => style.remove();
  }
}

/** The Escape that left selection mode lets go after we are gone; the page shouldn't act on it. */
function swallowEscapeUp() {
  const swallow = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopImmediatePropagation();
    window.removeEventListener('keyup', swallow, true);
  };
  window.addEventListener('keyup', swallow, true);
  setTimeout(() => window.removeEventListener('keyup', swallow, true), 1000);
}
