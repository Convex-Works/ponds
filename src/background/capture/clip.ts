// Turning what a capture gathered into a Clip record. Pure.

import { baseName, titleFromFileName } from '../../shared/clip';
import type { Anchor, CaptureGeometry, Clip, ElementContext, PageMeta } from '../../shared/types';
import { isVideoType } from '../../shared/media';
import { EXTENSIONS, newClipPath } from '../../vault/format';

/** The tab fields a clip's source is built from. */
export interface TabInfo {
  url?: string;
  title?: string;
  favIconUrl?: string;
}

export interface ClipInput {
  id: string;
  kind: 'element' | 'region' | 'page' | 'image' | 'video' | 'recording';
  createdAt: number;
  note: string;
  /** The tab's title at save time. Names the media file, which is never renamed after. */
  tabTitle: string | undefined;
  source: PageMeta;
  /** The media file's bytes, described. `type` picks the extension; videos give their `duration` in seconds. */
  media: { type: string; sha256: string; size: number; width: number; height: number; duration?: number };
  mediaUrl?: string;
  context?: ElementContext;
  anchor?: Anchor;
  capture?: CaptureGeometry;
  content?: string;
}

/** A new clip, with its vault path chosen from the page it came from. Throws for a media type Ponds doesn't write, or a video without its duration. */
export function buildClip(input: ClipInput): Clip {
  const { type, duration, ...media } = input.media;
  const extension = EXTENSIONS[type];
  if (!extension) throw new Error(`No file extension for ${type}`);
  if (isVideoType(type) && duration === undefined) throw new Error('A video needs its duration');
  const clip: Clip = {
    id: input.id,
    kind: input.kind,
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
    note: input.note.trim(),
    media: { path: newClipPath(fileTitle(input), input.createdAt, extension), ...media, ...(duration !== undefined ? { duration } : {}) },
    source: input.source,
    content: input.content ?? '',
  };
  // Only fields that are there, so clip.json stays clean.
  if (input.mediaUrl !== undefined) clip.mediaUrl = input.mediaUrl;
  if (input.context) clip.context = input.context;
  if (input.anchor) clip.anchor = input.anchor;
  if (input.capture) clip.capture = input.capture;
  return clip;
}

/**
 * What the media file is named after: the tab's title; for a saved image or
 * video on an untitled page, its own file name when it says something; else
 * the site.
 */
function fileTitle(input: ClipInput): string {
  const title = input.tabTitle?.trim();
  if (title) return title;
  if (input.mediaUrl && /^https?:/i.test(input.mediaUrl)) {
    try {
      const name = titleFromFileName(decodeURIComponent(baseName(new URL(input.mediaUrl).pathname)));
      if (name) return name;
    } catch {
      // A malformed URL or escape: fall through.
    }
  }
  return input.source.domain;
}

/** What the tab says about its page. */
export function pageOf(tab: TabInfo): PageMeta {
  const url = tab.url ?? '';
  let domain = '';
  try {
    domain = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    // Leave it empty.
  }
  const page: PageMeta = { url, title: tab.title || url, domain };
  if (tab.favIconUrl) page.favicon = tab.favIconUrl;
  return page;
}

/**
 * Takes Defuddle's metadata over what the tab said, except the URL and domain.
 * The tab's favicon wins: it is the one the browser actually loaded.
 */
export function mergeMeta(page: PageMeta, meta: PageMeta | undefined): PageMeta {
  if (!meta) return page;
  const merged: PageMeta = { ...page };
  for (const key of ['title', 'description', 'author', 'published', 'site', 'favicon'] as const) {
    const value = meta[key]?.trim();
    if (!value) continue;
    if (key === 'favicon' && page.favicon) continue;
    merged[key] = value;
  }
  return merged;
}
