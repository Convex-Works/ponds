// What a selection is and says: the element context and anchor sent with a save.

import type { Anchor, ElementContext, Rect } from '@/shared/types';
import { MEDIA, kindOf, labelOf, selectorOf, shorten, visibleText, type Skip } from './target';

const MAX_TEXT = 2000;
const MAX_ALT = 500;
const HEADINGS = 'h1,h2,h3,h4,h5,h6,[role=heading]';
const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'head']);

export function elementContext(element: Element): ElementContext {
  const context: ElementContext = {
    kind: kindOf(element),
    label: labelOf(element),
    text: visibleText(element, MAX_TEXT),
    headings: headingsAbove(element),
  };
  const media = element.matches(MEDIA) ? [element] : [];
  media.push(...element.querySelectorAll(MEDIA));
  const alt = altOf(media);
  if (alt) context.alt = alt;
  return context;
}

export function elementAnchor(element: Element): Anchor {
  const r = element.getBoundingClientRect();
  return {
    selector: selectorOf(element),
    text: shorten(visibleText(element, 300), 200),
    box: { x: r.left, y: r.top, width: r.width, height: r.height },
    scroll: { x: scrollX, y: scrollY },
    viewport: { width: innerWidth, height: innerHeight },
    dpr: devicePixelRatio,
  };
}

/**
 * The video an element is or holds, when exactly one is on screen and it
 * plays from a file Ponds can download, not a stream (blob:, MediaSource).
 */
export function videoFile(element: Element): { video: HTMLVideoElement; src: string } | undefined {
  const onScreen = (video: HTMLVideoElement) => {
    const r = video.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  };
  const videos = element instanceof HTMLVideoElement ? [element] : [...element.querySelectorAll('video')].filter(onScreen);
  const video = videos.length === 1 ? videos[0] : undefined;
  const src = video?.currentSrc || video?.src || '';
  return video && /^https?:/i.test(src) ? { video, src } : undefined;
}

/**
 * For a dragged rectangle: the text whose lines sit inside it, the media it
 * overlaps and the headings above its top edge. Subtrees whose box lies
 * wholly outside are skipped, so large pages stay quick.
 */
export function regionContext(rect: Rect, skip: Skip): ElementContext {
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const overlaps = (r: DOMRect) => r.right > rect.x && r.left < right && r.bottom > rect.y && r.top < bottom;
  const centred = (r: DOMRect) => {
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    return cx >= rect.x && cx <= right && cy >= rect.y && cy <= bottom;
  };

  const parts: string[] = [];
  let length = 0;
  const media: Element[] = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
      const element = node as Element;
      if (SKIP_TAGS.has(element.localName) || skip(element)) return NodeFilter.FILTER_REJECT;
      const r = element.getBoundingClientRect();
      // Collapsed boxes (floats, absolute children) can still hold visible content.
      if (r.width > 0 && r.height > 0 && !overlaps(r)) return NodeFilter.FILTER_REJECT;
      if (element.matches(MEDIA) && r.width > 0 && r.height > 0) {
        media.push(element);
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_SKIP;
    },
  });
  for (let node = walker.nextNode(); node && length < MAX_TEXT; node = walker.nextNode()) {
    if (node.nodeType !== 3) continue;
    const text = node.textContent?.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    range.selectNodeContents(node);
    if (![...range.getClientRects()].some(centred)) continue;
    parts.push(text);
    length += text.length + 1;
  }
  range.detach();

  const context: ElementContext = {
    kind: 'region',
    label: 'region',
    text: parts.join(' ').slice(0, MAX_TEXT),
    headings: [],
  };
  const top = topElement(rect, skip);
  const heading = top?.closest(HEADINGS);
  if (heading) {
    // The region starts at a heading: that one first, then the ones it sits under.
    const text = shorten(visibleText(heading, 300), 200);
    context.headings = [...(text ? [text] : []), ...headingsAbove(heading, levelOf(heading))].slice(0, 3);
  } else if (top) {
    context.headings = headingsAbove(top);
  }
  const alt = altOf(media);
  if (alt) context.alt = alt;
  return context;
}

/** The page element at the top middle of a rectangle, a little inside it. */
function topElement(rect: Rect, skip: Skip): Element | undefined {
  const x = rect.x + rect.width / 2;
  const y = rect.y + Math.min(rect.height / 2, 8);
  return document.elementsFromPoint(x, y).find((element) => !skip(element)) ?? undefined;
}

/**
 * Up to three headings above an element, closest first: the nearest one
 * before it, then each enclosing heading of a higher level (an h3, the h2
 * above it, the h1 above that). A heading inside the element doesn't count.
 * `below` starts the chain under a given level (for a heading's own parents).
 */
export function headingsAbove(element: Element, below = 7): string[] {
  const all = document.querySelectorAll(HEADINGS);
  const found: string[] = [];
  let level = below;
  for (let i = all.length - 1; i >= 0 && found.length < 3; i--) {
    const heading = all[i]!;
    if (element.contains(heading) || heading.contains(element)) continue;
    if (!(heading.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    const headingLevel = levelOf(heading);
    if (headingLevel >= level) continue;
    if (!heading.getClientRects().length) continue; // hidden
    const text = shorten(visibleText(heading, 300), 200);
    if (!text) continue;
    found.push(text);
    level = headingLevel;
  }
  return found;
}

function levelOf(heading: Element): number {
  const tag = /^h([1-6])$/.exec(heading.localName);
  if (tag) return Number(tag[1]);
  return Number(heading.getAttribute('aria-level')) || 2;
}

/** Alt text, aria-labels and titles of media, deduplicated. */
function altOf(media: Element[]): string | undefined {
  const seen = new Set<string>();
  for (const element of media.slice(0, 20)) {
    const value =
      element.getAttribute('alt') ||
      element.getAttribute('aria-label') ||
      element.getAttribute('title') ||
      (element.localName === 'svg' ? element.querySelector('title')?.textContent : null) ||
      // A <picture> is named by its <img>.
      element.querySelector('img[alt]')?.getAttribute('alt');
    const text = value?.replace(/\s+/g, ' ').trim();
    if (text) seen.add(text);
  }
  const alt = [...seen].join(' · ');
  return alt ? shorten(alt, MAX_ALT) : undefined;
}
