// How a post on X becomes clips. Pure.

import type { Clip, PageMeta } from '../shared/types';
import type { XPost } from './timeline';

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

/** What tells one post's clip from another: its picture, or for a post without any, the post. */
export function clipKey(clip: Pick<Clip, 'imageUrl' | 'source'>): string | undefined {
  return clip.imageUrl ?? clip.source?.url;
}

/**
 * The clips a post should have and doesn't yet: one per picture, or for a
 * post without any, one card with its text (`null`).
 */
export function missingClips(post: XPost, known: Set<string | undefined>): (XPost['media'][number] | null)[] {
  if (post.media.length) return post.media.filter((media) => !known.has(media.url));
  return known.has(postSource(post).url) ? [] : [null];
}
