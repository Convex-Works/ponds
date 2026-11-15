// Reads posts out of the JSON X's own web app receives. Pure, and small enough
// to run in X's page (entrypoints/x-bridge.content.ts). X's internal format
// changes, so anything unrecognised is reported, never taken for the end of a list.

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
  const raw = tweet.note_tweet?.note_tweet_results?.result?.text ?? tweet.full_text ?? legacy.full_text;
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
  const created = Date.parse(tweet.created_at ?? legacy.created_at);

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
  return { posts: [...posts.values()], end: terminated || (addedEntries && entries === 0), recognized };
}
