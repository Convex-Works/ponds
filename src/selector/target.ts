// Finds the most meaningful element under the pointer.
//
// Ported from visual-comments (MIT, Convex Works), `packages/client/src/lib/
// core/target.ts`: the ranking of controls / media / content / groups, the
// magnet radius probes, skipping layout wrappers, widening to a meaningful
// parent, labels, `selectorOf` and `visibleText`. Surfaces, frames, pins and
// threads are left out; the region is always the viewport. Everything is in
// viewport CSS pixels.

import type { Rect } from '@/shared/types';

export interface Target {
  element: Element;
  /** The visible part of the element's box, within the viewport. */
  box: Rect;
  /** Corner radius, so the highlight takes the element's shape. */
  radius: number;
  /** What it is and what it says, e.g. `button “Sign up”`. */
  label: string;
}

/** How far the pull reaches, in CSS pixels. */
export const MAGNET = 14;
/** Elements covering more of the viewport than this are layout, not something to clip. */
const LAYOUT_SHARE = 0.6;
/** Controls up to this size take in what they contain, as a button takes its icon and text. */
const COMPACT = { width: 480, height: 56 };

const CONTROL =
  'a[href],button,input,select,textarea,label,summary,[contenteditable],[tabindex]:not([tabindex="-1"]),' +
  '[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[role=option]';
export const MEDIA = 'img,svg,canvas,video,picture,iframe,embed,object,[role=img]';
const CONTENT = 'h1,h2,h3,h4,h5,h6,p,li,td,th,dt,dd,blockquote,pre,figcaption,caption,legend';
const GROUP =
  'section,article,aside,nav,header,footer,form,table,tr,fieldset,dialog,figure,ul,ol,' +
  '[role=region],[role=dialog],[role=row],[role=grid],[role=table],[role=tablist],[role=listitem],' +
  '[role=cell],[role=gridcell],[role=columnheader]';

/** Pictures, which count at any size. */
const PICTURE = 'img,picture,video,canvas';
/** A box painted with an image (sites like X draw photos this way). */
const BACKGROUND_PICTURE = /url\(|image-set\(/;

const SVG = 'http://www.w3.org/2000/svg';
const TRANSPARENT = /^transparent$|,\s*0\)$|\/\s*0\)$/;

/** Elements that are never targets, such as our own host. */
export type Skip = (element: Element) => boolean;

/**
 * What can be seen at a point: the topmost element, never something it
 * covers (a link under a lightbox's backdrop). Normally that is one
 * `elementFromPoint` call; `Scan.target` then walks up its ancestors. Only
 * when the topmost element paints nothing there (an invisible overlay laid
 * over an image, as some sites do) do we look underneath, and then only
 * through layers that paint nothing.
 *
 * Frames are turned off for pointer events while selecting (so their clicks
 * don't go through), which hides them from hit testing; they are put back
 * here when the topmost hit contains one under the point.
 */
function elementsAt(x: number, y: number, skip: Skip, frames: Element[], paint: Paint): Element[] {
  const top = document.elementFromPoint(x, y);
  if (!top) return [];
  const hit = skip(top) || !paint.paints(top) ? seeThrough(x, y, skip, paint) : top;
  if (!hit) return [];
  for (const frame of frames) {
    if (!hit.contains(frame)) continue;
    const r = frame.getBoundingClientRect();
    if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) return [frame];
  }
  return [hit];
}

/**
 * The first element at the point that paints something, top down. Everything
 * above it painted nothing, so nothing hides it; anything below it is hidden.
 */
function seeThrough(x: number, y: number, skip: Skip, paint: Paint): Element | undefined {
  for (const element of document.elementsFromPoint(x, y)) {
    if (skip(element)) continue;
    const name = element.localName;
    if (name === 'body' || name === 'html') return undefined;
    if (paint.paints(element)) return element;
  }
  return undefined;
}

/** Whether an element shows anything of its own, remembered for one scan. */
class Paint {
  private known = new Map<Element, boolean>();

  paints(element: Element): boolean {
    let paints = this.known.get(element);
    if (paints === undefined) {
      paints = measurePaint(element);
      this.known.set(element, paints);
    }
    return paints;
  }
}

function measurePaint(element: Element): boolean {
  const style = getComputedStyle(element);
  // Invisible things (a transparent <img> over a background image) show nothing.
  if (style.visibility !== 'visible' || style.opacity === '0') return false;
  if (element.namespaceURI === SVG || element.matches(MEDIA) || element.matches(CONTROL)) return true;
  return ownText(element) || boxed(style);
}

// Area mode only needs the painted media under the pointer, without magnet probes.
export function mediaAt(x: number, y: number, skip: Skip) {
  const [hit] = elementsAt(x, y, skip, [], new Paint());
  if (hit instanceof HTMLImageElement || hit instanceof HTMLVideoElement || hit instanceof HTMLCanvasElement) return hit;
}

/**
 * The element nearest the point, or undefined for open space. Under the
 * pointer, the innermost meaningful element wins. A smaller one within
 * `radius` pulls the pointer onto it, as long as it sits inside that element.
 */
export function targetAt(x: number, y: number, skip: Skip, frames: Element[], radius = MAGNET): Target | undefined {
  const scan = new Scan(skip);
  const paint = new Paint();
  const width = innerWidth;
  const height = innerHeight;
  const found = new Map<Element, Rect>();
  for (const [dx, dy] of probes(radius)) {
    const px = x + dx;
    const py = y + dy;
    if (px < 0 || py < 0 || px >= width || py >= height) continue;
    for (const hit of elementsAt(px, py, skip, frames, paint)) {
      const element = scan.target(hit);
      if (element && !found.has(element)) found.set(element, scan.box(element));
    }
  }

  let inner: { element: Element; box: Rect } | undefined;
  for (const [element, box] of found) {
    if (distance(box, x, y) === 0 && (!inner || area(box) < area(inner.box))) inner = { element, box };
  }
  let pull: { element: Element; box: Rect; gap: number } | undefined;
  for (const [element, box] of found) {
    const gap = distance(box, x, y);
    if (gap === 0 || gap > radius) continue;
    if (inner && !(area(box) < area(inner.box) && inner.element.contains(element))) continue;
    if (!pull || gap < pull.gap || (gap === pull.gap && area(box) < area(pull.box))) pull = { element, box, gap };
  }
  const chosen = pull ?? inner;
  return chosen && scan.describe(chosen.element, chosen.box);
}

/**
 * The target an element stands for, without a pointer position: used for the
 * first highlight, from the innermost `:hover` element, before the pointer
 * has moved.
 */
export function targetOf(hit: Element, skip: Skip): Target | undefined {
  const scan = new Scan(skip);
  const element = scan.target(hit);
  return element && scan.describe(element, scan.box(element));
}

/**
 * The meaningful element around this one. Unlike the hover ranking, large
 * (layout-sized) elements count here: widening is the user asking for more.
 */
export function widen(target: Target, skip: Skip): Target | undefined {
  const scan = new Scan(skip, true);
  const own = elementBox(target.element);
  for (let element = target.element.parentElement; element; element = element.parentElement) {
    if (!scan.candidate(element)) continue;
    const box = elementBox(element);
    if (area(box) > area(own) * 1.02) return scan.describe(element, scan.box(element));
  }
  return undefined;
}

/** The same target measured again, after the page scrolled or changed. */
export function remeasure(target: Target, skip: Skip): Target | undefined {
  if (!target.element.isConnected) return undefined;
  const scan = new Scan(skip, true);
  return scan.describe(target.element, scan.box(target.element));
}

/** One pass over the document, remembering what it has measured. */
class Scan {
  private ranks = new Map<Element, number>();

  constructor(
    private skip: Skip,
    /** Let large, layout-sized elements count, for widening. */
    private wide = false,
  ) {}

  /** The visible part of an element's box, within the viewport. */
  box(element: Element): Rect {
    const r = element.getBoundingClientRect();
    const x = Math.max(r.left, 0);
    const y = Math.max(r.top, 0);
    return {
      x,
      y,
      width: Math.max(Math.min(r.right, innerWidth) - x, 0),
      height: Math.max(Math.min(r.bottom, innerHeight) - y, 0),
    };
  }

  /**
   * How much an element means on its own: 0 for wrappers and layout, then
   * groups and boxes, content, controls and media.
   */
  rank(element: Element): number {
    let rank = this.ranks.get(element);
    if (rank === undefined) {
      rank = this.measure(element);
      this.ranks.set(element, rank);
    }
    return rank;
  }

  private measure(element: Element): number {
    const name = element.localName;
    if (name === 'html' || name === 'body' || name === 'head') return 0;
    if (this.skip(element)) return 0;
    // Paths and groups inside an SVG belong to the SVG.
    if (element.namespaceURI === SVG && (name !== 'svg' || element.parentElement?.closest('svg'))) return 0;
    const r = element.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return 0;
    const style = getComputedStyle(element);
    if (style.visibility !== 'visible' || style.opacity === '0') return 0;
    // A big image is still the image (a lightbox, a hero photo), not layout.
    if (element.matches(PICTURE) || BACKGROUND_PICTURE.test(style.backgroundImage)) return 4;
    if (!this.wide && r.width * r.height > innerWidth * innerHeight * LAYOUT_SHARE) return 0;
    if (element.matches(CONTROL) || element.matches(MEDIA)) return 4;
    if (element.matches(CONTENT) || ownText(element)) return 3;
    if (element.matches(GROUP) || boxed(style)) return 2;
    return 0;
  }

  candidate(element: Element) {
    return this.rank(element) > 0;
  }

  /** The element a hit stands for: its nearest meaningful ancestor, taken in by a compact control. */
  target(hit: Element): Element | undefined {
    let element: Element | null = hit;
    while (element && !this.candidate(element)) element = element.parentElement;
    if (!element) return undefined;
    const control = element.parentElement?.closest(CONTROL);
    if (control && this.candidate(control)) {
      const r = control.getBoundingClientRect();
      if (r.width <= COMPACT.width && r.height <= COMPACT.height) element = control;
    }
    // A wrapper the same size as what it wraps is the same thing; keep the one that means more.
    for (let parent = element.parentElement; parent && sameBox(parent, element); parent = parent.parentElement) {
      if (this.rank(parent) < this.rank(element)) break;
      element = parent;
    }
    return element;
  }

  describe(element: Element, box: Rect): Target {
    const radius = parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;
    return { element, box, radius: Math.min(radius, box.width / 2, box.height / 2), label: labelOf(element) };
  }
}

export function labelOf(element: Element): string {
  const field = element.querySelector('input,textarea,select');
  const name =
    element.getAttribute('aria-label') ||
    element.getAttribute('alt') ||
    element.getAttribute('title') ||
    element.getAttribute('placeholder') ||
    // Long text makes a poor label and is slow to measure; the first part will do.
    shorten(visibleText(element, 200), 200) ||
    // A label or wrapper around a field is named by the field.
    field?.getAttribute('placeholder') ||
    field?.getAttribute('aria-label');
  const label = name ? `${kindOf(element)} “${shorten(name, 60)}”` : kindOf(element);
  const column = columnOf(element);
  return column ? `${label} in “${shorten(column, 40)}”` : label;
}

/** A table cell's column heading, so a bare number says what it counts. */
function columnOf(element: Element): string | undefined {
  if (element.localName !== 'td') return undefined;
  const index = [...(element.parentElement?.children ?? [])].indexOf(element);
  const head = element.closest('table')?.querySelector('thead tr')?.children[index];
  return head ? visibleText(head) || undefined : undefined;
}

const ROLES: Record<string, string> = {
  button: 'button', link: 'link', tab: 'tab', menuitem: 'menu item', checkbox: 'checkbox',
  switch: 'switch', option: 'option', row: 'row', cell: 'cell', gridcell: 'cell',
  columnheader: 'column header', listitem: 'list item', region: 'region', dialog: 'dialog',
  tablist: 'tabs', grid: 'table', table: 'table', img: 'image', heading: 'heading',
};
const TAGS: Record<string, string> = {
  a: 'link', button: 'button', select: 'menu', textarea: 'field', label: 'label', summary: 'button',
  img: 'image', picture: 'image', svg: 'graphic', canvas: 'graphic', video: 'video', iframe: 'embed',
  embed: 'embed', object: 'embed',
  h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading',
  p: 'text', li: 'list item', td: 'cell', th: 'column header', tr: 'row', table: 'table',
  ul: 'list', ol: 'list', nav: 'navigation', header: 'header', footer: 'footer', aside: 'sidebar',
  section: 'section', article: 'article', form: 'form', dialog: 'dialog', figure: 'figure',
  blockquote: 'quote', pre: 'code', caption: 'caption', figcaption: 'caption', legend: 'legend',
};

/** Tags that say more than a role a page gives them, e.g. a table row that is also a link. */
const STRUCTURE = new Set(['tr', 'td', 'th', 'li']);

export function kindOf(element: Element): string {
  if (STRUCTURE.has(element.localName)) return TAGS[element.localName]!;
  const role = ROLES[element.getAttribute('role') ?? ''];
  if (role) return role;
  if (element.localName === 'input') {
    const type = element.getAttribute('type') ?? 'text';
    return type === 'checkbox' || type === 'radio' ? type : type === 'button' || type === 'submit' ? 'button' : 'field';
  }
  const tag = TAGS[element.localName];
  if (tag) return tag;
  if (ownText(element)) return 'text';
  // A box painted with a photo (X draws images this way) is an image.
  return BACKGROUND_PICTURE.test(getComputedStyle(element).backgroundImage) ? 'image' : 'box';
}

/**
 * A short path to the element: from the nearest ancestor with an id, or one
 * the page names with `data-testid`, by tag and position.
 */
export function selectorOf(element: Element): string {
  const parts: string[] = [];
  for (let node: Element | null = element; node && node.localName !== 'html'; node = node.parentElement) {
    if (node.id) {
      parts.unshift(`#${CSS.escape(node.id)}`);
      break;
    }
    const testId = node.getAttribute('data-testid');
    if (testId) {
      const selector = `[data-testid="${CSS.escape(testId)}"]`;
      if (document.querySelectorAll(selector).length === 1) {
        parts.unshift(selector);
        break;
      }
    }
    const current: Element = node;
    let part = CSS.escape(current.localName);
    const twins = current.parentElement
      ? [...current.parentElement.children].filter((child) => child.localName === current.localName)
      : [];
    if (twins.length > 1) part += `:nth-of-type(${twins.indexOf(current) + 1})`;
    parts.unshift(part);
  }
  return parts.join(' > ');
}

/**
 * Rendered text, whitespace collapsed. `innerText` lays out, so very large
 * elements read `textContent` instead when only a short `max` is wanted.
 */
export function visibleText(element: Element, max = Infinity): string {
  const raw =
    max < Infinity && (element.textContent?.length ?? 0) > max * 20
      ? (element.textContent ?? '')
      : ((element as HTMLElement).innerText ?? element.textContent ?? '');
  const text = raw.replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max) : text;
}

function ownText(element: Element) {
  for (const node of element.childNodes) if (node.nodeType === 3 && node.textContent?.trim()) return true;
  return false;
}

function boxed(style: CSSStyleDeclaration) {
  if (!TRANSPARENT.test(style.backgroundColor) || style.backgroundImage !== 'none' || style.boxShadow !== 'none') return true;
  return (['Top', 'Right', 'Bottom', 'Left'] as const).some(
    (side) => parseFloat(style[`border${side}Width`]) > 0 && !TRANSPARENT.test(style[`border${side}Color`]),
  );
}

function sameBox(a: Element, b: Element) {
  const r = a.getBoundingClientRect();
  const s = b.getBoundingClientRect();
  return (
    Math.abs(r.left - s.left) < 1 && Math.abs(r.top - s.top) < 1 &&
    Math.abs(r.right - s.right) < 1 && Math.abs(r.bottom - s.bottom) < 1
  );
}

/** The pointer, then rings around it, so nearby elements are found as well as the one under it. */
function probes(radius: number): [number, number][] {
  const points: [number, number][] = [[0, 0]];
  for (const [reach, count] of [[radius / 2, 4], [radius, 8]] as const) {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (count === 4 ? Math.PI / 4 : 0);
      points.push([Math.cos(angle) * reach, Math.sin(angle) * reach]);
    }
  }
  return points;
}

function distance(box: Rect, x: number, y: number) {
  const dx = Math.max(box.x - x, 0, x - (box.x + box.width));
  const dy = Math.max(box.y - y, 0, y - (box.y + box.height));
  return Math.hypot(dx, dy);
}

/** The element's whole box (not clipped to the viewport), in viewport CSS pixels. */
export function elementBox(element: Element): Rect {
  const r = element.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

const area = (box: Rect) => box.width * box.height;
export const shorten = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
