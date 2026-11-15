// Fetches the file of a video as is: one a user saved from a page, or an X
// post's from video.twimg.com. It works where an image fetch does (see
// fetch-image.ts): hosts that allow other origins, and the tab's own site. A
// stream (blob:, MediaSource) has no file to fetch.

import { MAX_VIDEO_BYTES, videoTypeOf } from '@/shared/media';

/** Long enough for MAX_VIDEO_BYTES on a slow connection. */
const TIMEOUT_MS = 120_000;
const TOO_LARGE = 'This video is over 100 MB.';

export async function fetchVideo(src: string): Promise<{ blob: Blob } | { error: string }> {
  if (!/^https?:/i.test(src)) return { error: "This video streams, so there's no file to save." };
  let error = "Couldn't download this video.";
  // Without cookies first: a wildcard CORS answer refuses credentialed requests.
  for (const credentials of ['omit', 'include'] as const) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(src, { credentials, signal: controller.signal, cache: 'no-store' });
      if (!response.ok || !response.body) continue;
      if (Number(response.headers.get('content-length') ?? 0) > MAX_VIDEO_BYTES) return { error: TOO_LARGE };
      const mime = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      // Servers often say application/octet-stream; then the extension decides.
      const type = videoTypeOf({ type: mime.startsWith('video/') ? mime : '', name: new URL(src).pathname });
      if (!type) return { error: 'Ponds keeps MP4, WebM and MOV videos.' };
      // Read in parts, so a server that doesn't say the size can't push more than the limit.
      const parts: Uint8Array[] = [];
      let size = 0;
      const reader = response.body.getReader();
      for (let read = await reader.read(); !read.done; read = await reader.read()) {
        size += read.value.byteLength;
        if (size > MAX_VIDEO_BYTES) {
          await reader.cancel();
          return { error: TOO_LARGE };
        }
        parts.push(read.value);
      }
      if (size === 0) continue;
      return { blob: new Blob(parts as BlobPart[], { type }) };
    } catch (failure) {
      if (credentials === 'include') console.warn('[ponds] video download failed', src, failure);
      if (controller.signal.aborted) error = 'The video took too long to download.';
    } finally {
      clearTimeout(timer);
    }
  }
  return { error };
}
