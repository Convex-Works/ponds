// Fetches the original of an image a user saved from a page.
//
// Ponds has no site permissions. A fetch from the extension works when the
// image's host allows other origins (most CDNs send
// `Access-Control-Allow-Origin: *`) or when it is on the tab's own site
// (the context-menu click grants activeTab for it). Anything else returns
// null and the caller falls back to a screenshot.

import { imageTypeOf } from '@/shared/media';

const TIMEOUT_MS = 12_000;
const MAX_BYTES = 40 * 1024 * 1024;

export interface FetchedImage {
  blob: Blob;
  type: string;
  width: number;
  height: number;
}

export async function fetchImage(src: string): Promise<FetchedImage | null> {
  if (!/^(https?:|data:image\/)/i.test(src)) return null; // blob: URLs belong to the page
  // Without cookies first: a wildcard CORS answer refuses credentialed requests.
  // With cookies second, for images on the tab's own site behind a sign-in.
  for (const credentials of ['omit', 'include'] as const) {
    const image = await attempt(src, credentials);
    if (image) return image;
    if (src.startsWith('data:')) break;
  }
  return null;
}

async function attempt(src: string, credentials: RequestCredentials): Promise<FetchedImage | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(src, { credentials, signal: controller.signal, cache: 'force-cache' });
    if (!response.ok) return null;
    const declared = Number(response.headers.get('content-length') ?? 0);
    if (declared > MAX_BYTES) return null;
    const blob = await response.blob();
    if (blob.size === 0 || blob.size > MAX_BYTES) return null;
    const mime = (blob.type || response.headers.get('content-type') || '').split(';')[0]!.trim().toLowerCase();
    // Servers often say application/octet-stream; then the extension decides.
    const type = imageTypeOf({ type: mime.startsWith('image/') ? mime : '', name: src.startsWith('data:') ? '' : new URL(src).pathname });
    if (!type) return null; // SVG and friends: the screenshot shows them as they look
    const bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    bitmap.close();
    // Spacers and tracking pixels aren't what the user meant.
    if (width < 16 || height < 16) return null;
    return { blob: blob.type === type ? blob : new Blob([blob], { type }), type, width, height };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
