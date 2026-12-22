// Builds the text that goes into the model next to a clip's image. Pure, so
// it can be tested without the model.
//
// EmbeddingGemma 2 prompts (model card, "Task Instruction Prefixes"):
//   query:    `task: search result | query: {query}`
//   document: `title: {title or "none"} | text: {content}`
// Media go in the text as `<|image|>` or `<|video|>` placeholders. The
// "meaning" vector is a search document whose content is the clip's image or
// video followed by what we know about it; the "visual" vector is the media
// alone, without any prompt.

import { clipTitle, isVideoClip } from '../shared/clip';
import type { Clip } from '../shared/types';

export const IMAGE_PLACEHOLDER = '<|image|>';
export const VIDEO_PLACEHOLDER = '<|video|>';

/** Only the opening of the page's Markdown goes in (no chunking in alpha). */
export const CONTENT_OPENING_CHARS = 1500;

/**
 * Caps per field. Mean pooling weighs every token alike, so a long element
 * text or page body would drown out the image and the note.
 */
const LIMITS = {
  title: 300,
  note: 2000,
  label: 200,
  text: 1000,
  alt: 300,
  heading: 200,
  description: 400,
  byline: 200,
} as const;

/**
 * Hard cap for the whole text (~1,500 tokens). With the image's 280 tokens,
 * or a video's frames (shared/model.ts VIDEO_FRAMES), this stays under the
 * ~2,700 tokens a WebGPU batch can take.
 */
export const MAX_TEXT_CHARS = 6000;

/** The search query prompt (meaning space). */
export function queryPrompt(query: string): string {
  return `task: search result | query: ${clean(query, 1000)}`;
}

/**
 * The meaning-vector document for a clip: title, then the image or video,
 * then note, element context, source and the opening of the page. Contains
 * exactly one placeholder: `<|video|>` for a video, else `<|image|>`, so an
 * image clip's prompt (and fingerprint) doesn't depend on videos existing.
 */
export function meaningPrompt(clip: Clip): string {
  const title = clean(clipTitle(clip), LIMITS.title) || 'none';
  const parts = new Parts();

  parts.add(clean(clip.note, LIMITS.note));

  const context = clip.context;
  if (context) {
    parts.add(clean(context.label, LIMITS.label));
    parts.add(clean(context.alt ?? '', LIMITS.alt));
    const headings = context.headings
      .map((h) => clean(h, LIMITS.heading))
      .filter(Boolean)
      .reverse() // outermost first reads like a breadcrumb
      .join(' › ');
    parts.add(headings);
    parts.add(clean(context.text, LIMITS.text));
  }

  const source = clip.source;
  if (source) {
    const byline = [source.domain, source.site, source.author && `by ${source.author}`]
      .map((s) => clean(s ?? '', LIMITS.byline))
      .filter(Boolean);
    parts.add(unique(byline).join(' · '));
    parts.add(clean(source.description ?? '', LIMITS.description));
  }
  parts.add(clean(markdownToText(clip.content), CONTENT_OPENING_CHARS));

  // Title appears in the prefix; don't repeat it in the body.
  const body = parts.join(title);
  const placeholder = isVideoClip(clip) ? VIDEO_PLACEHOLDER : IMAGE_PLACEHOLDER;
  const prompt = `title: ${title} | text: ${placeholder}${body ? `\n${body}` : ''}`;
  return prompt.length > MAX_TEXT_CHARS ? prompt.slice(0, MAX_TEXT_CHARS) : prompt;
}

/** Text fields, skipping empties and anything already said earlier. */
class Parts {
  private list: string[] = [];

  add(part: string): void {
    if (part) this.list.push(part);
  }

  join(title: string): string {
    const kept: string[] = [];
    let seen = title.toLowerCase();
    for (const part of this.list) {
      const lower = part.toLowerCase();
      if (seen.includes(lower)) continue;
      kept.push(part);
      seen += `\n${lower}`;
    }
    return kept.join('\n');
  }
}

function unique(list: string[]): string[] {
  const seen = new Set<string>();
  return list.filter((s) => {
    const key = s.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Collapses whitespace, defuses the model's special tokens (`<|image|>`,
 * `<|video|>`, `<bos>`, ...) so page text can never add a media placeholder, and cuts to
 * `max` chars at a word boundary when possible.
 */
export function clean(text: string, max: number): string {
  let s = text
    .replace(/<\|/g, '< |')
    .replace(/\|>/g, '| >')
    .replace(/<(bos|eos|pad|mask|unk)>/gi, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length > max) {
    const cut = s.slice(0, max);
    const space = cut.lastIndexOf(' ');
    s = (space > max * 0.8 ? cut.slice(0, space) : cut).trimEnd() + '…';
  }
  return s;
}

/**
 * Light Markdown → text: keeps link and image text, drops URLs, markup and
 * code fences, which are noise for the embedding.
 */
export function markdownToText(markdown: string): string {
  return markdown
    .replace(/```[^\n]*\n?/g, ' ') // fence markers (keep the code itself)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1') // images → alt
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links → text
    .replace(/<[^>]+>/g, ' ') // stray HTML
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '') // headings, quotes, list markers
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/^\s*([-*_]\s*){3,}$/gm, ' ') // horizontal rules
    .replace(/\|/g, ' ') // table pipes
    .replace(/\s+/g, ' ')
    .trim();
}
