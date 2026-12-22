// Reads posts out of the JSON X's own web app receives. Pure, and small enough
// to run in X's page (entrypoints/x-bridge.content.ts). X's internal format
// changes, so anything unrecognised is reported, never taken for the end of a list.

const BOOKMARK_LISTS = new Set(['BookmarkTimeline', 'bookmarkSearchQuery', 'bookmarkCollectionQuery', 'Bookmarks', 'BookmarkFolderTimeline', 'BookmarkSearchTimeline']);

/** X can rename the operation while keeping the same bookmark response. */
export function isBookmarkTimeline(operation: string, body: unknown): boolean {
  return BOOKMARK_LISTS.has(operation) || !!(body as Json | null)?.data?.bookmark_timeline_v2?.timeline;
}

/** History ships the first page as a JSON string inside an inline script. Decode only that string. */
export function initialBookmarks(script: string): XTimeline | undefined {
  const start = script.indexOf('"{\\"data\\":{\\"bookmark_timeline_v2\\":{');
  if (start < 0) return;
  for (let i = start + 1; i < script.length; i++) {
    if (script[i] === '\\') i++;
    else if (script[i] === '"') {
      try {
        return parseTimeline(JSON.parse(JSON.parse(script.slice(start, i + 1))));
      } catch {
        break;
      }
    }
  }
  return { posts: [], end: false, recognized: false };
}

export interface XPost {
  id: string;
  handle: string;
  name: string;
  text: string;
  /** ISO 8601. */
  published: string;
  /** Photos, and the still of a video or GIF. */
  media: XMedia[];
}

export interface XMedia {
  url: string;
  alt: string;
  /** A video's or GIF's MP4 files on video.twimg.com. */
  video?: XVideo;
}

export interface XVideo {
  /** Seconds, 0 when X doesn't say (GIFs). */
  duration: number;
  /** `bitrate` is 0 when X doesn't say. */
  variants: { url: string; bitrate: number }[];
}

export interface XTimeline {
  posts: XPost[];
  /** X said there is nothing further down. */
  end: boolean;
  /** The response held a timeline at all. */
  recognized: boolean;
  /** A visible tweet that no longer matches our parser. Deleted posts don’t count. */
  unreadable?: number;
}

type Json = Record<string, any>;

/** Milliseconds since 1970 hidden in a post's id, for when X doesn't say when it was posted. */
const idTime = (id: string) => Number((BigInt(id) >> 22n) + 1288834974657n);

function unwrap(result: Json | undefined): Json | undefined {
  if (result?.__typename === 'TweetWithVisibilityResults') return unwrap(result.tweet);
  return result?.__typename === 'Tweet' ? result : undefined;
}

// X's web app moved fields around between versions, so each is read from
// wherever either version keeps it.
function parsePost(result: Json | undefined): XPost | undefined {
  const outer = unwrap(result);
  // A repost carries the post itself, which is what gets bookmarked.
  const original = outer?.legacy?.retweeted_status_results?.result ?? outer?.legacy?.retweeted_status_result?.result;
  const tweet = unwrap(original) ?? outer;
  if (!tweet) return;
  const legacy: Json = tweet.legacy ?? {};
  const author = tweet.core?.user_results?.result;
  const user = author?.user ?? author;
  const handle = user?.core?.screen_name ?? user?.legacy?.screen_name;
  const raw = tweet.note_tweet?.note_tweet_results?.result?.text ?? tweet.details?.full_text ?? tweet.full_text ?? legacy.full_text;
  if (!/^\d+$/.test(tweet.rest_id ?? '') || !/^\w{1,15}$/.test(handle ?? '') || typeof raw !== 'string') return;

  const list: Json[] = tweet.media_entities2 ?? legacy.extended_entities?.media ?? legacy.entities?.media ?? [];
  const media = list
    .map((m): XMedia => {
      const variants = ((m.video_info?.variants ?? []) as Json[])
        .filter((v) => v.content_type === 'video/mp4' && String(v.url).startsWith('https://video.twimg.com/'))
        .map((v) => ({ url: String(v.url), bitrate: Number(v.bitrate) || 0 }));
      const still = { url: String(m.media_url_https ?? ''), alt: String(m.ext_alt_text ?? '') };
      return variants.length ? { ...still, video: { duration: (Number(m.video_info.duration_millis) || 0) / 1000, variants } } : still;
    })
    .filter((m) => m.url.startsWith('https://pbs.twimg.com/'));
  // X ends the text of a post with media with a link to it, and escapes these three.
  const text = (media.length ? raw.replace(/\s*https:\/\/t\.co\/\w+\s*$/, '') : raw)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
  const created = tweet.details?.created_at_ms != null ? Number(tweet.details.created_at_ms) : Date.parse(tweet.created_at ?? legacy.created_at);

  return {
    id: tweet.rest_id,
    handle,
    name: user?.core?.name ?? user?.legacy?.name ?? handle,
    text,
    published: new Date(Number.isFinite(created) ? created : idTime(tweet.rest_id)).toISOString(),
    media,
  };
}

export function parseTimeline(body: unknown): XTimeline {
  const posts = new Map<string, XPost>();
  let recognized = false;
  let unreadable = 0;
  let addedEntries = false;
  let entries = 0;
  let terminated = false;

  /** Every post under `value`, however X nests it, but not the posts those quote. */
  function collect(value: unknown, depth: number): void {
    if (depth > 35 || !value || typeof value !== 'object') return;
    const node = value as Json;
    if (node.promotedMetadata || node.promoted_metadata) return;
    if (node.tweet_results) {
      const post = parsePost(node.tweet_results.result);
      if (post) posts.set(post.id, post);
      else if (unwrap(node.tweet_results.result)) unreadable++;
      return;
    }
    for (const child of Object.values(node)) collect(child, depth + 1);
  }

  function isCursor(entry: Json): boolean {
    return /^cursor-/.test(entry.entry_id ?? entry.entryId ?? '') || !!(entry.content?.cursor_type ?? entry.content?.cursorType);
  }

  function visit(value: unknown, depth: number): void {
    if (depth > 35 || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) return value.forEach((v) => visit(v, depth + 1));
    const node = value as Json;
    if (!Array.isArray(node.instructions)) return Object.values(node).forEach((v) => visit(v, depth + 1));
    recognized = true;
    for (const instruction of node.instructions) {
      const type = instruction.type ?? instruction.__typename;
      if (type === 'TimelineTerminateTimeline' && instruction.direction === 'Bottom') terminated = true;
      if (type === 'TimelineAddEntries') {
        addedEntries = true;
        entries += (instruction.entries ?? []).filter((entry: Json) => !isCursor(entry)).length;
      }
      collect(instruction, 0);
    }
  }

  visit(body, 0);
  // A page of nothing but cursors is how a list ends.
  return { posts: [...posts.values()], end: terminated || (addedEntries && entries === 0), recognized, ...(unreadable ? { unreadable } : {}) };
}
