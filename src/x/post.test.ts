import { describe, expect, it } from 'vitest';
import { clipKey, missingClips, postSource } from './post';
import type { XPost } from './timeline';

const post: XPost = { id: '1', handle: 'ada', name: 'Ada', text: 'Hello\nworld', published: '2025-02-03T10:00:00.000Z', media: [] };
const url = 'https://x.com/ada/status/1';
const media = [
  { url: 'https://pbs.twimg.com/media/a.jpg', alt: '' },
  { url: 'https://pbs.twimg.com/media/b.jpg', alt: '' },
];

describe('postSource', () => {
  it('describes the post', () => {
    expect(postSource(post)).toEqual({ url, title: '@ada: Hello world', domain: 'x.com', author: 'Ada (@ada)', published: post.published });
  });

  it('shortens long text without splitting an emoji, and titles a post with none', () => {
    expect(postSource({ ...post, text: '😀'.repeat(150) }).title).toBe(`@ada: ${'😀'.repeat(100)}…`);
    expect(postSource({ ...post, text: '' }).title).toBe('Post by @ada');
  });
});

describe('missingClips', () => {
  it('wants a card for a post with no pictures, once', () => {
    expect(missingClips(post, new Set())).toEqual([null]);
    expect(missingClips(post, new Set([clipKey({ source: postSource(post) })]))).toEqual([]);
  });

  it('wants each picture not saved yet, and no card', () => {
    const known = new Set([clipKey({ imageUrl: media[0]!.url, source: postSource(post) })]);
    expect(missingClips({ ...post, media }, known)).toEqual([media[1]]);
  });
});
