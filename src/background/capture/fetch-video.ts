// Fetches the file of a video a user saved from a page, as is. It works where
// an image fetch does (see fetch-image.ts): hosts that allow other origins,
// and the tab's own site. A stream (blob:, MediaSource) has no file to fetch.

import { MAX_VIDEO_BYTES, videoTypeOf } from '@/shared/media';

const TIMEOUT_MS = 60_000;

export async function fetchVideo(src: string): Promise<{ blob: Blob } | { error: string }> {
  if (!/^https?:/i.test(src)) return { error: "This video streams, so there's no file to save." };
  let error = "Couldn't download this video.";
  // Without cookies first: a wildcard CORS answer refuses credentialed requests.
  for (const credentials of ['omit', 'include'] as const) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(src, { credentials, signal: controller.signal, cache: 'force-cache' });
      if (!response.ok) continue;
      if (Number(response.headers.get('content-length') ?? 0) > MAX_VIDEO_BYTES) return { error: 'This video is over 100 MB.' };
      const blob = await response.blob();
      if (blob.size > MAX_VIDEO_BYTES) return { error: 'This video is over 100 MB.' };
      const mime = (blob.type || response.headers.get('content-type') || '').split(';')[0]!.trim().toLowerCase();
      // Servers often say application/octet-stream; then the extension decides.
      const type = videoTypeOf({ type: mime.startsWith('video/') ? mime : '', name: new URL(src).pathname });
      if (!type) return { error: 'Ponds keeps MP4, WebM and MOV videos.' };
      if (blob.size === 0) continue;
      return { blob: blob.type === type ? blob : new Blob([blob], { type }) };
    } catch (failure) {
      if (credentials === 'include') console.warn('[ponds] video download failed', src, failure);
      if (controller.signal.aborted) error = 'The video took too long to download.';
    } finally {
      clearTimeout(timer);
    }
  }
  return { error };
}
