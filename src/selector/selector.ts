// Drag for an area. Space toggles element picking. Only the selection and
// recording controls intercept the page, and both leave before commenting.

import { LONG_VIDEO_SECONDS, LONG_VIDEO_WARNING, MAX_RECORDING_SECONDS } from '@/shared/media';
import { on as onEvent, request, type SaveResult } from '@/shared/messages';
import type { Anchor, ElementContext, Rect } from '@/shared/types';
import { elementAnchor, elementContext, regionContext } from './context';
import { barSpot, clock } from './recording';
import { saveMedia, visibleRect, type MediaElement } from './media';
import { confirmSave, showNotePanel, swallowEscapeUp } from './note-panel';
import { adopt, adoptPage, BACKDROP_CSS, HOST_STYLE, PAGE_CSS, SHADOW_CSS } from './styles';
import { elementBox, mediaAt, remeasure, targetAt, targetOf, widen, type Target } from './target';

/** Movement beyond this, in CSS pixels, turns a press into a drag. */
const DRAG = 4;
/** Wheel distance (px) per widen/narrow step with Alt held. */
const WHEEL_STEP = 40;
const coordinate = new Intl.NumberFormat(navigator.language, { maximumFractionDigits: 0 });

type Mode = 'selecting' | 'dragging' | 'composing' | 'saving' | 'recording';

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
  readonly recording: boolean;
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
  const cursor = div('cursor');
  cursor.setAttribute('aria-hidden', 'true');
  const readout = div('readout');
  const actions = div('actions');
  const recordButton = action('Record', /Mac/.test(navigator.platform) ? '⌥↵' : 'Alt+↵');
  recordButton.setAttribute('aria-keyshortcuts', 'Alt+Enter');
  const saveButton = action('Save', '↵');
  saveButton.className = 'primary';
  saveButton.setAttribute('aria-keyshortcuts', 'Enter');
  actions.append(recordButton, saveButton);
  const err = div('err');
  err.setAttribute('role', 'alert');
  composer.append(actions, err);
  const shortcut = div('shortcut');
  const mediaButton = action('Save image');
  shortcut.append(mediaButton);
  layer.append(box, hl, tag, size, shortcut, composer, bar, cursor, readout);
  root.append(layer);
  for (const el of [hl, tag, box, size, shortcut, composer, err, cursor, readout]) el.hidden = true;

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
  let pageCursor = '';

  // ── State ──────────────────────────────────────────────────────────────
  let mode: Mode = 'selecting';
  let pointer: { x: number; y: number } | undefined;
  let press: Press | undefined;
  /** What the pointer hovers: the base target and, after ↑, the wider ones. */
  let hover: Target | undefined;
  let hoverBase: Element | undefined;
  let hoverInner: Target[] = [];
  let picked: Picked | undefined;
  let elements = false;
  let media: MediaElement | HTMLCanvasElement | undefined;
  let recording: { area: Rect; timer: number; listeners: AbortController; stopping: boolean } | undefined;
  let stopNotice: (() => void) | undefined;
  let recordingPanel: ReturnType<typeof showNotePanel> | undefined;
  let wheelSum = 0;
  /** Alt was used for a step: its keyup mustn't reach the browser (on Windows it focuses the menu). */
  let altUsed = false;
  let wheelTimer = 0;
  let frame = 0;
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
  // Keep the page's focus trap away from the buttons.
  on('focusin', (event) => {
    if (fromUs(event)) event.stopImmediatePropagation();
  });
  on('resize', schedule, { passive: true, signal });
  on('blur', cancelPress, { signal });
  on('pointercancel', cancelPress);
  on('pagehide', () => destroy(), { signal });
  document.addEventListener('scroll', schedule, { capture: true, passive: true, signal });
  document.documentElement.addEventListener('pointerleave', () => {
    pointer = media = undefined;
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

  recordButton.addEventListener('click', () => void record());
  saveButton.addEventListener('click', () => void save());
  mediaButton.addEventListener('click', async () => {
    if (!media || mode !== 'selecting') return;
    const element = media;
    if (element instanceof HTMLCanvasElement || (element instanceof HTMLVideoElement && !/^https?:/i.test(element.currentSrc || element.src))) {
      const rect = visibleRect(element);
      if (!rect) return;
      compose({ kind: 'region', rect: toDocument(rect) });
      return record();
    }
    destroy();
    await saveMedia(element instanceof HTMLVideoElement ? 'video' : 'image', element.currentSrc || element.src, element);
  });

  const under = [...document.querySelectorAll(':hover')].at(-1);
  if (under instanceof HTMLImageElement || under instanceof HTMLVideoElement || under instanceof HTMLCanvasElement) media = under;
  hint();
  draw();

  // ── Pointer ────────────────────────────────────────────────────────────
  function cancelPress() {
    press = undefined;
    if (mode === 'dragging') {
      mode = picked ? 'composing' : 'selecting';
      schedule();
    }
  }

  function onPointerMove(event: PointerEvent) {
    if (fromUs(event) && !press) {
      cursor.hidden = readout.hidden = true;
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
    if (fromUs(event) || mode === 'saving') return;
    // Not prevented: that would only stop the compatibility mouse events,
    // whose own default (focus, text selection) is stopped on mousedown.
    event.stopImmediatePropagation();
    if (event.button !== 0) return;
    pointer = { x: event.clientX, y: event.clientY };
    press = { ...pointer, scrollX, scrollY };
    shortcut.hidden = true;
  }

  function onPointerUp(event: PointerEvent) {
    if (fromUs(event) && !press) return;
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
    if (!elements) return schedule();
    aim();
    if (hover) compose({ kind: 'element', target: hover, inner: hoverInner });
  }

  /** Presses and clicks on the page don't reach it while selecting. */
  function block(event: Event) {
    if (fromUs(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function onWheel(event: WheelEvent) {
    // A plain wheel scrolls the page (and the composer) as usual.
    if (!elements || !event.altKey || mode === 'saving' || mode === 'dragging') return;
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
    if (event.ctrlKey || event.metaKey || event.isComposing) return;
    if (mode === 'saving') {
      if (event.key === 'Enter' || event.key === ' ') stop(event);
      return;
    }
    if (event.key === 'Escape') {
      stop(event);
      if (mode === 'dragging') cancelPress();
      else if (mode === 'composing') back();
      else destroy(true);
    } else if (event.key === ' ') {
      stop(event);
      if (event.repeat || press) return;
      elements = !elements;
      const under = elements && !pointer ? [...document.querySelectorAll(':hover')].at(-1) : undefined;
      hover = under && targetOf(under, skip);
      hoverBase = hover?.element;
      hoverInner = [];
      hint();
      back();
    } else if (event.key === 'Enter' && mode === 'composing') {
      stop(event);
      if (event.repeat) return;
      altUsed = event.altKey;
      if (event.altKey || root.activeElement === recordButton) void record();
      else void save();
    } else if (elements && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      stop(event);
      altUsed ||= event.altKey;
      step(event.key === 'ArrowUp');
    }
  }

  function onKeyUp(event: KeyboardEvent) {
    if (event.key === 'Alt' && altUsed) {
      altUsed = false;
      stop(event);
    }
    if (['Escape', ' ', 'Enter'].includes(event.key) || (elements && ['ArrowUp', 'ArrowDown'].includes(event.key))) stop(event);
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
    err.hidden = true;
    draw();
  }

  function back() {
    picked = undefined;
    mode = 'selecting';
    err.hidden = true;
    composer.hidden = true;
    schedule();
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
      request('capture/save', { to: 'background', ...target, viewport: { width: innerWidth, height: innerHeight } }),
    );
    if (gone) return;
    if (!result.ok) return showError(result.error);
    destroy();
    void confirmSave(result);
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
    time.setAttribute('aria-label', 'Elapsed time');
    const stopButton = document.createElement('button');
    stopButton.type = 'button';
    stopButton.textContent = 'Stop';
    stopButton.addEventListener('click', () => void finishRecording(true));
    const discardButton = document.createElement('button');
    discardButton.type = 'button';
    discardButton.textContent = 'Discard';
    discardButton.addEventListener('click', () => void finishRecording(false));
    stopNotice = onEvent('event/recording-stopped', () => {
      if (!recording) return;
      clearInterval(recording.timer);
      bar.hidden = box.hidden = true;
      recordingPanel = showNotePanel('saving');
    });
    // Chrome ended the share (its "Stop sharing", or the tab is going): the recording kept what it had.
    const offEnded = onEvent('event/recording-ended', ({ result }) => {
      if (!recording || recording.stopping) return;
      recording.stopping = true;
      clearInterval(recording.timer);
      recording.listeners.abort();
      complete(result);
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
    recording = { area, timer: window.setInterval(tick, 100), listeners, stopping: false };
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
    bar.hidden = true;
    complete(await ask(() => request('capture/record/stop', { to: 'background', save: true })));
  }

  function complete(result: SaveResult) {
    if (gone) return;
    destroy();
    if (recordingPanel) recordingPanel(result);
    else showNotePanel(result);
  }

  function showError(message: string) {
    err.textContent = message;
    err.hidden = false;
    draw();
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
    if (gone || recordingPanel) return;
    if (!host.isConnected) (document.documentElement ?? document.body).append(host);
    hl.hidden = tag.hidden = box.hidden = size.hidden = true;
    cursor.hidden = readout.hidden = true;
    if (mode !== 'selecting' || press) shortcut.hidden = true;
    layer.classList.toggle('picked', mode === 'composing');
    const aiming = mode === 'dragging' || (mode === 'selecting' && !elements);
    const nextCursor = aiming ? (pointer ? 'none' : 'crosshair') : 'default';
    if (mode !== 'recording' && pageCursor !== nextCursor) {
      pageSheet?.();
      pageCursor = nextCursor;
      pageSheet = adoptPage(PAGE_CSS + `html,html *{cursor:${pageCursor}!important}`);
    }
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
      if (elements) {
        aim();
        if (hover) {
          outline(hl, hover.box, hover.radius, 2);
          label(hover.label, hover.box);
        }
      }
      if (!press) showShortcut();
      if (!elements && pointer && !shortcut.matches(':hover')) {
        crosshair(pointer.x, pointer.y, `${coordinate.format(pointer.x)}\n${coordinate.format(pointer.y)}`);
      }
    } else if (mode === 'dragging' && press && pointer) {
      const rect = dragRect(press);
      outline(box, rect, 0, 0);
      crosshair(pointer.x, pointer.y, dimensions(rect));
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
      if (picked.kind === 'region') {
        size.textContent = dimensions(rect);
        size.hidden = false;
        place(size, clamp(rect.x, 6, innerWidth - size.offsetWidth - 6), rect.y >= 31 ? rect.y - 28 : rect.y + 6);
      }
      placeComposer(rect);
    }
    composer.hidden = !(mode === 'composing' || mode === 'saving');
    // The hint steps aside when the pointer comes near it.
    bar.classList.toggle('away', !!pointer && pointer.y > innerHeight - 64 && Math.abs(pointer.x - innerWidth / 2) < 260);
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
    composer.hidden = false;
    const width = composer.offsetWidth;
    const height = composer.offsetHeight;
    const bottom = rect.y + rect.height;
    const top = bottom + height + 18 <= innerHeight ? bottom + 10 : bottom - height - 10;
    place(composer, clamp(rect.x + rect.width - width, 8, innerWidth - width - 8), clamp(top, 8, innerHeight - height - 8));
  }

  function hint() {
    bar.replaceChildren(text('b', elements ? 'Click an element' : 'Drag to select an area'));
    if (elements) bar.append(text('span', '↑ ↓ Resize'));
    bar.append(text('kbd', 'Space'), text('span', elements ? 'Area' : 'Elements'), text('kbd', 'Esc'), text('span', 'Exit'));
  }

  function crosshair(x: number, y: number, value: string) {
    cursor.hidden = false;
    place(cursor, x, y);
    readout.textContent = value;
    readout.hidden = false;
    const left = x > innerWidth - 116;
    const above = y >= 38;
    readout.style.translate = `${left ? '-100%' : '0'} ${above ? '-100%' : '0'}`;
    place(readout, x + (left ? -9 : 9), y + (above ? -5 : 5));
  }

  function dimensions(rect: Rect) {
    return `${Math.round(rect.width)} × ${Math.round(rect.height)}`;
  }

  function showShortcut() {
    if (pointer && !shortcut.matches(':hover')) media = mediaAt(pointer.x, pointer.y, skip);
    const rect = media && visibleRect(media);
    const canvas = media instanceof HTMLCanvasElement;
    if (!media || !rect || (canvas ? Math.min(rect.width, rect.height) < 4 : rect.width < 96 || rect.height < 64)) {
      shortcut.hidden = true;
      return;
    }
    const video = media instanceof HTMLVideoElement ? media : undefined;
    const stream = video && !/^https?:/i.test(video.currentSrc || video.src);
    mediaButton.classList.toggle('record', canvas || !!stream);
    const label = canvas ? 'Record canvas' : stream ? 'Record video' : video ? 'Save video' : 'Save image';
    const seconds = video?.duration ?? 0;
    const duration = !stream && seconds > 0 && Number.isFinite(seconds) ? '  ·  ' + clock(Math.ceil(seconds)) : '';
    if (mediaButton.textContent !== label + duration) mediaButton.textContent = label + duration;
    mediaButton.title = !stream && seconds > LONG_VIDEO_SECONDS ? LONG_VIDEO_WARNING : label;
    shortcut.hidden = false;
    const width = shortcut.offsetWidth;
    const height = shortcut.offsetHeight;
    const y = rect.y >= height + 6 ? rect.y - height : Math.max(6, rect.y + Math.min(8, rect.height / 2));
    const x = rect.width < width ? rect.x + (rect.width - width) / 2 : rect.x + rect.width - width - 8;
    place(shortcut, clamp(x, 6, innerWidth - width - 6), y);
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
    stopNotice?.();
    if (recording) {
      clearInterval(recording.timer);
      recording.listeners.abort();
      // The page is going away mid-recording: keep what was recorded.
      if (!recording.stopping) {
        void request('capture/record/stop', { to: 'background', save: true }).catch(() => {});
      }
    }
    controller.abort();
    cancelAnimationFrame(frame);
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
    get recording() {
      return !!recording;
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

function action(label: string, shortcut?: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  if (shortcut) button.append(text('kbd', shortcut));
  return button;
}

function text(tagName: 'b' | 'span' | 'kbd', content: string) {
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
