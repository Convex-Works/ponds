// How a post on X becomes clips. Pure.

import { MAX_VIDEO_BYTES } from '../shared/media';
import type { Clip, PageMeta } from '../shared/types';
import type { XMedia, XPost, XVideo } from './timeline';

/** What the X features ask for, when they're turned on: reading x.com, and fetching its images at full size. */
export const X_ACCESS = { origins: ['https://x.com/*', 'https://pbs.twimg.com/*'] };

const TITLE_CHARS = 100;

export function postSource(post: XPost): PageMeta {
  const line = post.text.replace(/\s+/g, ' ').trim();
  const opening = Array.from(line);
  const quote = opening.length > TITLE_CHARS ? `${opening.slice(0, TITLE_CHARS).join('').trimEnd()}…` : line;
  return {
    url: `https://x.com/${post.handle}/status/${post.id}`,
    title: quote ? `@${post.handle}: ${quote}` : `Post by @${post.handle}`,
    domain: 'x.com',
    author: `${post.name} (@${post.handle})`,
    published: post.published,
  };
}

/** Two posts can share a media URL. The post ID keeps both sources and survives a handle change. */
export function clipsByPost(clips: Pick<Clip, 'mediaUrl' | 'source'>[]): Map<string, Set<string | undefined>> {
  const saved = new Map<string, Set<string | undefined>>();
  for (const clip of clips) {
    const id = clip.source?.url.match(/^https:\/\/x\.com\/\w+\/status\/(\d+)/)?.[1];
    if (!id) continue;
    const known = saved.get(id) ?? new Set<string | undefined>();
    known.add(clip.mediaUrl);
    saved.set(id, known);
  }
  return saved;
}

/**
 * The clips a post should have and doesn't yet: one per picture or video, or
 * for a post without any, one card with its text (`null`). With videos on, a
 * still doesn't count as the video, but any of its MP4 variants does.
 */
export function missingClips(post: XPost, known: Set<string | undefined>, videos = false): (XMedia | null)[] {
  if (post.media.length) return post.media.filter(({ url, video }) => {
    if (video?.variants.some((v) => known.has(v.url))) return false;
    return !known.has(url) || (videos && !!video && !!videoFile(video));
  });
  return known.has(undefined) ? [] : [null];
}

/**
 * The best MP4 whose size, estimated from its bitrate, is within MAX_VIDEO_BYTES.
 * Without a length or bitrate to go by (GIFs), the best there is: the fetch
 * stops at the limit.
 */
export function videoFile(video: XVideo): string | undefined {
  return video.variants
    .toSorted((a, b) => b.bitrate - a.bitrate)
    .find((v) => (v.bitrate * video.duration) / 8 <= MAX_VIDEO_BYTES)?.url;
}
