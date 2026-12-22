import { describe, expect, it } from 'vitest';
import { initialBookmarks, isBookmarkTimeline, parseTimeline } from './timeline';

const user = { rest_id: '42', core: { screen_name: 'Ada', name: 'Ada L' } };
const tweet = (id: string, legacy: object = {}, rest: object = {}) => ({
  __typename: 'Tweet',
  rest_id: id,
  core: { user_results: { result: user } },
  legacy: { full_text: `Post ${id}`, created_at: 'Mon Feb 03 10:00:00 +0000 2025', ...legacy },
  ...rest,
});
const entry = (result: object, id = 'tweet-1', content: object = {}) => ({ entryId: id, content: { itemContent: { tweet_results: { result } }, ...content } });
const page = (...entries: object[]) => ({
  data: { bookmark_timeline_v2: { timeline: { instructions: [{ type: 'TimelineAddEntries', entries }] } } },
});
const cursor = { entryId: 'cursor-bottom-1', content: { cursorType: 'Bottom', value: 'next' } };

it('reads embedded bookmarks without running inline code or picking up unrelated data', () => {
  const text = 'An "escaped" quote and a backslash \\';
  const embedded = JSON.stringify(JSON.stringify(page(entry(tweet('42', { full_text: text })), cursor)));
  expect(initialBookmarks('push(' + embedded + ');other()')?.posts[0]?.text).toBe(text);
  expect(initialBookmarks(embedded.slice(0, -2))?.recognized).toBe(false);
  expect(initialBookmarks('push("{\\"data\\":{\\"home\\":{}}}")')).toBeUndefined();
});

it('recognizes bookmark pages and errors without treating unrelated timelines as bookmarks', () => {
  expect(isBookmarkTimeline('BookmarkTimeline', null)).toBe(true);
  expect(isBookmarkTimeline('Bookmarks', null)).toBe(true);
  expect(isBookmarkTimeline('RenamedQuery', page(entry(tweet('1'))))).toBe(true);
  expect(isBookmarkTimeline('HomeTimeline', { data: { home: { timeline: { instructions: [] } } } })).toBe(false);
});

describe('parseTimeline', () => {
  it('reads a post and its pictures, dropping the link X appends for them', () => {
    const media = [{ media_url_https: 'https://pbs.twimg.com/media/a.jpg', ext_alt_text: 'A chair' }, { media_url_https: 'http://elsewhere.test/b.jpg' }];
    const { posts, end, recognized } = parseTimeline(page(entry(tweet('1', { full_text: 'Tom &amp; Jerry https://t.co/abc', extended_entities: { media } })), cursor));
    expect(recognized).toBe(true);
    expect(end).toBe(false);
    expect(posts).toEqual([
      {
        id: '1',
        handle: 'Ada',
        name: 'Ada L',
        text: 'Tom & Jerry',
        published: '2025-02-03T10:00:00.000Z',
        media: [{ url: 'https://pbs.twimg.com/media/a.jpg', alt: 'A chair' }],
      },
    ]);
  });

  it('reads short posts on BookmarkTimeline when the text and timestamp are in details', () => {
    const result = tweet('42', {}, { legacy: {}, details: { full_text: 'Short post', created_at_ms: '1738576800000' } });
    expect(parseTimeline(page(entry(result))).posts[0]).toMatchObject({
      id: '42', text: 'Short post', published: '2025-02-03T10:00:00.000Z',
    });
  });

  it('reads the MP4 files of a video and a GIF, and nothing else', () => {
    const video = {
      id_str: '1850000000000000001',
      media_key: '13_1850000000000000001',
      media_url_https: 'https://pbs.twimg.com/amplify_video_thumb/1850000000000000001/img/Ab12.jpg',
      type: 'video',
      original_info: { width: 1280, height: 720 },
      video_info: {
        aspect_ratio: [16, 9],
        duration_millis: 30033,
        variants: [
          { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/amplify_video/1850000000000000001/pl/Ab12.m3u8?tag=16' },
          { bitrate: 288000, content_type: 'video/mp4', url: 'https://video.twimg.com/amplify_video/1850000000000000001/vid/avc1/480x270/a.mp4?tag=16' },
          { bitrate: 2176000, content_type: 'video/mp4', url: 'https://video.twimg.com/amplify_video/1850000000000000001/vid/avc1/1280x720/b.mp4?tag=16' },
          { bitrate: 832000, content_type: 'video/mp4', url: 'https://elsewhere.test/c.mp4' },
        ],
      },
    };
    const gif = {
      id_str: '1850000000000000002',
      media_url_https: 'https://pbs.twimg.com/tweet_video_thumb/GcD3fG.jpg',
      type: 'animated_gif',
      original_info: { width: 498, height: 280 },
      video_info: { aspect_ratio: [249, 140], variants: [{ bitrate: 0, content_type: 'video/mp4', url: 'https://video.twimg.com/tweet_video/GcD3fG.mp4' }] },
    };
    const live = { media_url_https: 'https://pbs.twimg.com/media/live.jpg', type: 'video', video_info: { variants: [{ content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/live.m3u8' }] } };
    const { posts } = parseTimeline(page(entry(tweet('1', { extended_entities: { media: [video, gif, live] } }))));
    expect(posts[0]!.media).toEqual([
      {
        url: video.media_url_https,
        alt: '',
        video: {
          duration: 30.033,
          variants: [
            { url: 'https://video.twimg.com/amplify_video/1850000000000000001/vid/avc1/480x270/a.mp4?tag=16', bitrate: 288000 },
            { url: 'https://video.twimg.com/amplify_video/1850000000000000001/vid/avc1/1280x720/b.mp4?tag=16', bitrate: 2176000 },
          ],
        },
      },
      { url: gif.media_url_https, alt: '', video: { duration: 0, variants: [{ url: 'https://video.twimg.com/tweet_video/GcD3fG.mp4', bitrate: 0 }] } },
      { url: live.media_url_https, alt: '' },
    ]);
  });

  it('keeps a trailing link when the post has no media, and prefers the long form of the text', () => {
    expect(parseTimeline(page(entry(tweet('1', { full_text: 'See https://t.co/abc' })))).posts[0]!.text).toBe('See https://t.co/abc');
    const long = tweet('2', {}, { note_tweet: { note_tweet_results: { result: { text: 'The whole long post' } } } });
    expect(parseTimeline(page(entry(long))).posts[0]!.text).toBe('The whole long post');
  });

  it('takes the original of a repost, and unwraps posts with visibility limits', () => {
    const repost = tweet('1', { retweeted_status_result: { result: tweet('2') } });
    expect(parseTimeline(page(entry(repost))).posts[0]!.id).toBe('2');
    expect(parseTimeline(page(entry({ __typename: 'TweetWithVisibilityResults', tweet: tweet('3') }))).posts[0]!.id).toBe('3');
  });

  it('finds posts in conversation modules and skips ads and tombstones', () => {
    const module = { entryId: 'conversation-1', content: { items: [{ item: { itemContent: { tweet_results: { result: tweet('1') } } } }] } };
    const ad = entry(tweet('2'), 'promoted-1', { promotedMetadata: {} });
    const gone = entry({ __typename: 'TweetTombstone' }, 'tweet-3');
    expect(parseTimeline(page(module, ad, gone)).posts.map((p) => p.id)).toEqual(['1']);
  });

  it('reads the format X’s current web app uses', () => {
    const current = {
      __typename: 'Tweet',
      rest_id: '1885000000000000000',
      core: { user_results: { result: { user: { core: { screen_name: 'Ada', name: 'Ada L' } } } } },
      full_text: 'New format https://t.co/abc',
      media_entities2: [{ media_url_https: 'https://pbs.twimg.com/media/a.jpg', ext_alt_text: 'A chair' }],
      quoted_tweet_results: { result: tweet('9') },
    };
    const item = { __typename: 'TimelineTweet', tweet_results: { result: current } };
    const instruction = {
      __typename: 'TimelineAddEntries',
      entries: [
        { entry_id: 'tweet-1', content: { __typename: 'TimelineTimelineItem', content: item } },
        { entry_id: 'conversation-1', content: { items: [{ item: { content: { tweet_results: { result: tweet('2') } } } }] } },
        { entry_id: 'promoted-1', content: { content: { promoted_metadata: {}, tweet_results: { result: tweet('3') } } } },
        { entry_id: 'b', content: { __typename: 'TimelineTimelineCursor', cursor_type: 'Bottom', value: 'next' } },
      ],
    };
    const { posts, end } = parseTimeline({ data: { search_by_raw_query: { bookmarks_search_timeline: { timeline: { instructions: [instruction] } } } } });
    expect(end).toBe(false);
    expect(posts.map((p) => p.id)).toEqual(['1885000000000000000', '2']);
    expect(posts[0]).toMatchObject({ handle: 'Ada', name: 'Ada L', text: 'New format', media: [{ url: 'https://pbs.twimg.com/media/a.jpg', alt: 'A chair' }] });
    expect(posts[0]!.published).toBe('2025-01-30T16:19:56.263Z');

    const last = { __typename: 'TimelineAddEntries', entries: [{ entry_id: 'x', content: { cursor_type: 'Top', value: 't' } }] };
    expect(parseTimeline({ timeline: { instructions: [last] } }).end).toBe(true);
    expect(parseTimeline(page(entry({ ...current, core: undefined })))).toMatchObject({ posts: [], unreadable: 1 });
  });

  it('takes the original of a repost in the current format', () => {
    const repost = tweet('1', { retweeted_status_results: { result: tweet('2') } });
    expect(parseTimeline(page(entry(repost))).posts[0]!.id).toBe('2');
  });

  it('ends at a page of only cursors or when X terminates the list, not at an empty response', () => {
    expect(parseTimeline(page(cursor)).end).toBe(true);
    const terminated = { timeline: { instructions: [{ type: 'TimelineTerminateTimeline', direction: 'Bottom' }] } };
    expect(parseTimeline(terminated).end).toBe(true);
    expect(parseTimeline({ data: {} })).toEqual({ posts: [], end: false, recognized: false });
    expect(parseTimeline(null).recognized).toBe(false);
  });
});
