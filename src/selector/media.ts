// Media shortcuts and the browser's context menus share the same download,
// screenshot fallback and confirmation. No Ponds UI may be in the screenshot.

import { request } from '@/shared/messages';
import type { Rect } from '@/shared/types';
import { elementAnchor, elementContext } from './context';
import { confirmSave } from './note-panel';

export type MediaElement = HTMLImageElement | HTMLVideoElement;

export function visibleRect(element: Element): Rect | null {
  const r = element.getBoundingClientRect();
  const x = Math.max(r.left, 0);
  const y = Math.max(r.top, 0);
  const width = Math.min(r.right, innerWidth) - x;
  const height = Math.min(r.bottom, innerHeight) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

export async function saveMedia(kind: 'image' | 'video', src: string, element?: MediaElement) {
  window.__pondsNotePanel?.destroy();
  const context = element ? elementContext(element) : { kind, label: kind, text: '', headings: [] };
  const caption = element?.closest('figure')?.querySelector('figcaption')?.textContent?.replace(/\s+/g, ' ').trim();
  if (caption && !context.text) context.text = caption.slice(0, 2000);
  const described = { to: 'background' as const, src, context, ...(element ? { anchor: elementAnchor(element) } : {}) };
  // Let the compositor drop the selector before an image's fallback screenshot.
  if (kind === 'image') await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const failed = { ok: false as const, error: 'Couldn’t reach Ponds. Try again.' };
  const started = await (kind === 'image'
    ? request('capture/image', { ...described, rect: element ? visibleRect(element) : null, viewport: { width: innerWidth, height: innerHeight } })
    : request('capture/video', described)).catch(() => failed);
  await confirmSave(started ?? failed, kind === 'video');
}
