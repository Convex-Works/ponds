// Selection mode: highlight on hover, click to pick an element, drag for a
// rectangle, then a small composer for the note, which saves a still or
// starts recording the area (the offscreen document records; here only a
// frame around the area and a bar, both outside it so they aren't in the
// video). Plain DOM, one host element with a closed shadow root, no framework.
//
// Event handling follows visual-comments (MIT, Convex Works): the overlay
// takes no pointer events, so the wheel scrolls the page as usual, and
// capture-phase listeners on the window keep presses and clicks from
// reaching the page while selection mode is on.

import { LONG_VIDEO_SECONDS, LONG_VIDEO_WARNING, MAX_RECORDING_SECONDS } from '@/shared/media';
import { on as onEvent, request, type SaveResult } from '@/shared/messages';
import type { Anchor, ElementContext, Rect } from '@/shared/types';
import { elementAnchor, elementContext, regionContext, videoFile } from './context';
import { barSpot, clock } from './recording';
import { BACKDROP_CSS, HOST_STYLE, PAGE_CSS, SHADOW_CSS } from './styles';
import { elementBox, remeasure, targetAt, targetOf, widen, type Target } from './target';

/** Movement beyond this, in CSS pixels, turns a press into a drag. */
const DRAG = 4;
/** Wheel distance (px) per widen/narrow step with Alt held. */
const WHEEL_STEP = 40;
const TOAST_MS = 3200;

type Mode = 'selecting' | 'dragging' | 'composing' | 'saving' | 'recording' | 'done';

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
  /** Stops a recording and saves it. False when nothing is being recorded. */
  stopRecording(): boolean;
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
  const act = div('act');
  const second = document.createElement('button');
  second.type = 'button';
  const info = span('len');
  act.append(second, text('span', '⌥↵'), info);
  const warn = div('warn');
  warn.textContent = LONG_VIDEO_WARNING;
  const err = div('err');
  composer.append(note, meta, act, warn, err);
  layer.append(box, hl, tag, size, composer, bar);
  root.append(layer);
  for (const el of [hl, tag, box, size, composer, warn, err]) el.hidden = true;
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
  /** The file of the video the picked element holds: the second action saves it instead of recording. */
  let file: ReturnType<typeof videoFile>;
  let recording: { area: Rect; startedAt: number; timer: number; listeners: AbortController; stopping: boolean } | undefined;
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
  second.addEventListener('click', () => void (file ? saveVideo() : record()));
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
    if (event.key === 'Enter' && event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing) {
      event.preventDefault();
      altUsed = true;
      void (file ? saveVideo() : record());
    } else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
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
      setAction(videoFile(next.element));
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
    what.textContent = next.kind === 'element' ? next.target.label : 'area';
    keys.textContent = next.kind === 'element' ? '⌥↑↓ · ↵ save · esc' : '↵ save · esc';
    err.hidden = true;
    composer.hidden = false;
    setAction(next.kind === 'element' ? videoFile(next.target.element) : undefined);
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

  /** The second action: "Save video" for a video with a file, else "Record". */
  function setAction(next: typeof file) {
    file = next;
    const seconds = file?.video.duration ?? NaN;
    second.textContent = file ? 'Save video' : 'Record';
    info.textContent = !file ? `up to ${clock(MAX_RECORDING_SECONDS)}` : seconds > 0 && seconds < Infinity ? clock(Math.ceil(seconds)) : '';
    warn.hidden = !(seconds > LONG_VIDEO_SECONDS);
    measureComposer();
  }

  /** What is picked, as sent to the background; undefined (and said) when it has gone from the page. */
  function describe(): { kind: 'element' | 'region'; rect: Rect; context: ElementContext; anchor?: Anchor } | undefined {
    if (!picked) return undefined;
    if (picked.kind === 'region') {
      const rect = toViewport(picked.rect);
      return { kind: 'region', rect, context: regionContext(rect, skip) };
    }
    const element = picked.target.element;
    if (!element.isConnected) return void showError('That part of the page changed. Pick it again.');
    return { kind: 'element', rect: elementBox(element), context: elementContext(element), anchor: elementAnchor(element) };
  }

  /** Sends with the selector hidden, so it isn't in the screenshot or the recording, and shows it again after. */
  async function whileHidden(send: () => Promise<SaveResult>): Promise<SaveResult> {
    mode = 'saving';
    host.style.setProperty('visibility', 'hidden', 'important');
    await nextFrame();
    await nextFrame();
    const result = await ask(send);
    if (!gone) {
      host.style.cssText = HOST_STYLE;
      mode = 'composing';
    }
    return result;
  }

  async function save() {
    if (mode !== 'composing') return;
    const target = describe();
    if (!target) return;
    const result = await whileHidden(() =>
      request('capture/save', { to: 'background', ...target, note: note.value, viewport: { width: innerWidth, height: innerHeight } }),
    );
    if (gone) return;
    if (result.ok) return saved(result.id);
    showError(result.error);
  }

  /** Downloads the video's file, with the composer showing until it is saved. */
  async function saveVideo() {
    if (mode !== 'composing' || !file) return;
    const target = describe();
    if (!target) return;
    const { src } = file;
    const started = await whileHidden(() =>
      request('capture/video', {
        to: 'background',
        src,
        note: note.value,
        context: target.context,
        ...(target.anchor ? { anchor: target.anchor } : {}),
      }),
    );
    if (gone) return;
    let result = started;
    if (started.ok) {
      mode = 'saving';
      const label = what.textContent;
      what.textContent = 'Saving video…';
      note.readOnly = true;
      result = await ask(() => request('clip/saving', { to: 'background', id: started.id }));
      if (gone) return;
      mode = 'composing';
      what.textContent = label;
      note.readOnly = false;
    }
    if (result.ok) return saved(result.id);
    setAction(undefined);
    showError(`${result.error} Press ⌥↵ to record it instead.`);
  }

  async function record() {
    if (mode !== 'composing') return;
    const target = describe();
    if (!target) return;
    const area = clip(target.rect);
    if (area.width < 4 || area.height < 4) return showError('The selection is off screen. Scroll it back into view.');
    const result = await whileHidden(() =>
      request('capture/record', {
        to: 'background',
        note: note.value,
        rect: area,
        viewport: { width: innerWidth, height: innerHeight },
        dpr: devicePixelRatio,
        context: target.context,
        ...(target.anchor ? { anchor: target.anchor } : {}),
      }),
    );
    if (gone) {
      if (result.ok) void request('capture/record/stop', { to: 'background', save: false }).catch(() => {});
      return;
    }
    if (!result.ok) return showError(result.error);

    // The page is the user's again while recording, Enter and Esc included (they
    // may be what is being recorded): only ⌥↵, ⌥Esc and the bar are ours.
    mode = 'recording';
    controller.abort();
    pageSheet?.();
    pageSheet = undefined;
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    window.addEventListener('keydown', (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      altUsed = true;
      stop(event);
      void finishRecording(event.key === 'Enter');
    }, options);
    window.addEventListener('keyup', (event) => {
      if (event.key === 'Alt' && altUsed) {
        altUsed = false;
        stop(event);
      }
    }, options);
    window.addEventListener('resize', () => draw(), { signal: listeners.signal });
    window.addEventListener('pagehide', () => destroy(), { signal: listeners.signal });

    const time = text('b', clock(0));
    const stopButton = document.createElement('button');
    stopButton.type = 'button';
    stopButton.textContent = 'Stop';
    stopButton.addEventListener('click', () => void finishRecording(true));
    const discardButton = document.createElement('button');
    discardButton.type = 'button';
    discardButton.textContent = 'Discard';
    discardButton.addEventListener('click', () => void finishRecording(false));
    // Chrome ended the share (its "Stop sharing", or the tab is going): the recording kept what it had.
    const offEnded = onEvent('event/recording-ended', ({ result }) => {
      if (!recording || recording.stopping) return;
      recording.stopping = true;
      clearInterval(recording.timer);
      recording.listeners.abort();
      showRecorded(result);
    });
    listeners.signal.addEventListener('abort', offEnded);
    const long = text('span', `Over ${LONG_VIDEO_SECONDS} s — keep clips short`);
    long.hidden = true;
    bar.replaceChildren(time, stopButton, discardButton, text('span', '⌥↵ save · ⌥esc discard'), long);
    bar.classList.add('rec');
    const startedAt = performance.now();
    const tick = () => {
      const seconds = (performance.now() - startedAt) / 1000;
      if (seconds >= MAX_RECORDING_SECONDS) return void finishRecording(true);
      time.textContent = clock(seconds);
      long.hidden = seconds <= LONG_VIDEO_SECONDS;
      draw();
    };
    recording = { area, startedAt, timer: window.setInterval(tick, 250), listeners, stopping: false };
    tick();
  }

  /** ⌥↵, Stop, the shortcut again or the time limit save; ⌥Esc and Discard discard. */
  async function finishRecording(save: boolean) {
    if (!recording || recording.stopping) return;
    recording.stopping = true;
    clearInterval(recording.timer);
    recording.listeners.abort();
    if (!save) {
      void request('capture/record/stop', { to: 'background', save: false }).catch(() => {});
      return destroy(true);
    }
    box.hidden = true;
    bar.replaceChildren(text('b', 'Saving…'));
    draw();
    showRecorded(await ask(() => request('capture/record/stop', { to: 'background', save: true })));
  }

  function showRecorded(result: SaveResult) {
    if (gone) return;
    if (result.ok) return saved(result.id);
    bar.replaceChildren(text('b', result.error));
    bar.classList.add('fail');
    toast(TOAST_MS * 2);
  }

  function showError(message: string) {
    err.textContent = message;
    err.hidden = false;
    measureComposer();
    draw();
    note.focus({ preventScroll: true });
  }

  /** Leaves selection mode, showing "Saved to Ponds" for a moment. */
  function saved(clipId: string) {
    setBar('done', clipId);
    toast(TOAST_MS);
  }

  /** Leaves selection mode with only the bar showing what it says, for `ms`. */
  function toast(ms: number) {
    mode = 'done';
    recording = undefined;
    controller.abort();
    pageSheet?.();
    pageSheet = undefined;
    for (const el of [hl, tag, box, size, composer]) el.hidden = true;
    bar.classList.remove('rec');
    bar.style.transform = '';
    bar.classList.add('toast');
    bar.hidden = false;
    toastTimer = window.setTimeout(() => destroy(), ms);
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
    if (mode === 'recording' && recording) {
      // Just outside the area, so the frame isn't in the video.
      if (!recording.stopping) outline(box, recording.area, 0, 2);
      composer.hidden = true;
      bar.hidden = false;
      const spot = barSpot(recording.area, { width: bar.offsetWidth, height: bar.offsetHeight }, { width: innerWidth, height: innerHeight });
      if (spot) place(bar, spot.x, spot.y);
      bar.hidden = !spot;
      return;
    }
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

  function setBar(state: 'selecting' | 'done', clipId?: string) {
    bar.replaceChildren();
    if (state === 'selecting') {
      bar.append(text('b', 'Click'), text('span', 'to clip'), text('b', 'Drag'), text('span', 'for an area'),
        text('b', '↑ ↓'), text('span', 'wider / narrower'), text('b', 'Esc'), text('span', 'to exit'));
    } else {
      const open = document.createElement('button');
      open.type = 'button';
      open.textContent = 'Open library';
      open.addEventListener('click', () => {
        void request('library/open', { to: 'background', clipId }).catch(() => {});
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
    if (recording) {
      clearInterval(recording.timer);
      recording.listeners.abort();
      // The page is going away mid-recording: keep what was recorded.
      if (!recording.stopping) void request('capture/record/stop', { to: 'background', save: true }).catch(() => {});
    }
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
    stopRecording() {
      if (!recording) return false;
      void finishRecording(true);
      return true;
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

/** A request's answer, or why there is none. */
async function ask(send: () => Promise<SaveResult>): Promise<SaveResult> {
  try {
    return (await send()) ?? { ok: false, error: "Couldn't save. Try again." };
  } catch (error) {
    return {
      ok: false,
      error: /context invalidated/i.test(String(error)) ? 'Ponds was updated. Reload the page to clip.' : "Couldn't reach Ponds. Try again.",
    };
  }
}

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
