import { describe, expect, it } from 'vitest';
import { MAX_VIDEO_BYTES } from '../shared/media';
import { clipsByPost, missingClips, postSource, videoFile } from './post';
import type { XPost } from './timeline';

const post: XPost = { id: '1', handle: 'ada', name: 'Ada', text: 'Hello\nworld', published: '2025-02-03T10:00:00.000Z', media: [] };
const url = 'https://x.com/ada/status/1';
const media = [
  { url: 'https://pbs.twimg.com/media/a.jpg', alt: '' },
  { url: 'https://pbs.twimg.com/media/b.jpg', alt: '' },
];
const lo = { url: 'https://video.twimg.com/v/480x270/lo.mp4', bitrate: 288_000 };
const hi = { url: 'https://video.twimg.com/v/1280x720/hi.mp4', bitrate: 2_176_000 };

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
    expect(missingClips(post, clipsByPost([{ source: postSource(post) }]).get(post.id)!)).toEqual([]);
  });

  it('wants each picture not saved yet, and no card', () => {
    const known = clipsByPost([{ mediaUrl: media[0]!.url, source: postSource(post) }]).get(post.id)!;
    expect(missingClips({ ...post, media }, known)).toEqual([media[1]]);
  });

  it('keeps distinct bookmarks sharing media and recognizes a renamed author', () => {
    const saved = clipsByPost([{ mediaUrl: media[0]!.url, source: postSource(post) }]);
    const second = { ...post, id: '2', media };
    expect(missingClips(second, saved.get(second.id) ?? new Set())).toEqual(media);
    const renamed = { ...post, handle: 'other', media };
    expect(missingClips(renamed, saved.get(renamed.id)!)).toEqual([media[1]]);
  });

  it('adds a video alongside an existing still only when enabled and no variant is saved', () => {
    const video = { url: 'https://pbs.twimg.com/amplify_video_thumb/1/img/v.jpg', alt: '', video: { duration: 5, variants: [lo, hi] } };
    const withVideo = { ...post, media: [video] };
    expect(missingClips(withVideo, new Set())).toEqual([video]);
    expect(missingClips(withVideo, new Set([video.url]))).toEqual([]);
    expect(missingClips(withVideo, new Set([lo.url]))).toEqual([]);
    expect(missingClips(withVideo, new Set([video.url]), true)).toEqual([video]);
    expect(missingClips(withVideo, new Set([lo.url, video.url]), true)).toEqual([]);
    expect(missingClips(withVideo, new Set([hi.url]), true)).toEqual([]);
  });
});

describe('videoFile', () => {
  it('takes the best file that fits', () => {
    expect(videoFile({ duration: 30, variants: [lo, hi] })).toBe(hi.url);
    const tooLongForHi = Math.ceil((MAX_VIDEO_BYTES * 8) / hi.bitrate) + 1;
    expect(videoFile({ duration: tooLongForHi, variants: [hi, lo] })).toBe(lo.url);
  });

  it('takes none when even the smallest is too large', () => {
    expect(videoFile({ duration: 10 * 60 * 60, variants: [lo, hi] })).toBeUndefined();
  });

  it('takes the best file of a GIF, whose length X doesn’t give', () => {
    const gif = { url: 'https://video.twimg.com/tweet_video/g.mp4', bitrate: 0 };
    expect(videoFile({ duration: 0, variants: [gif] })).toBe(gif.url);
    expect(videoFile({ duration: 0, variants: [lo, hi] })).toBe(hi.url);
  });
});
