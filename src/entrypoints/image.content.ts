// Injected by "Save Image to Ponds" (context menu, which grants activeTab).
// The background first sets `window.__pondsImageSrc` to the image's URL.
// Finds that image on the page, describes it, asks the background to save
// it, then shows the note panel.

import { elementAnchor, elementContext } from '@/selector/context';
import { showNotePanel, type NotePanel } from '@/selector/note-panel';
import { request } from '@/shared/messages';
import type { ElementContext, Rect } from '@/shared/types';

declare global {
  interface Window {
    __pondsImageSrc?: string;
    __pondsNotePanel?: NotePanel;
  }
}

export default defineContentScript({
  registration: 'runtime',
  noScriptStartedPostMessage: true,
  async main(): Promise<void> {
    const src = window.__pondsImageSrc;
    window.__pondsImageSrc = undefined;
    if (!src) return;
    window.__pondsNotePanel?.destroy();

    const image = findImage(src);
    const rect = image ? visibleRect(image) : null;
    const context = image ? imageContext(image) : { kind: 'image', label: 'image', text: '', headings: [] };

    const panel = showNotePanel(rect, () => {
      if (window.__pondsNotePanel === panel) window.__pondsNotePanel = undefined;
    });
    window.__pondsNotePanel = panel;

    try {
      const result = await request('capture/image', {
        to: 'background',
        src,
        rect,
        viewport: { width: innerWidth, height: innerHeight },
        context,
        ...(image ? { anchor: elementAnchor(image) } : {}),
      });
      if (result?.ok) panel.saved(result.id);
      else panel.failed(result?.error ?? "Couldn't save. Try again.");
    } catch (error) {
      panel.failed(/context invalidated/i.test(String(error)) ? 'Ponds was updated. Reload the page.' : "Couldn't reach Ponds. Try again.");
    }
  },
});

/** The image the menu was opened on: the visible one with that source, largest on screen first. */
function findImage(src: string): HTMLImageElement | undefined {
  let best: { image: HTMLImageElement; area: number } | undefined;
  for (const image of document.images) {
    if (image.currentSrc !== src && image.src !== src) continue;
    const r = visibleRect(image);
    const area = r ? r.width * r.height : 0;
    if (!best || area > best.area) best = { image, area };
  }
  return best?.image;
}

/** The part of an element inside the viewport, or null when none of it is. */
function visibleRect(element: Element): Rect | null {
  const r = element.getBoundingClientRect();
  const x = Math.max(r.left, 0);
  const y = Math.max(r.top, 0);
  const width = Math.min(r.right, innerWidth) - x;
  const height = Math.min(r.bottom, innerHeight) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** The image's context, plus the caption of the figure it sits in (an image has no text of its own). */
function imageContext(image: HTMLImageElement): ElementContext {
  const context = elementContext(image);
  const caption = image.closest('figure')?.querySelector('figcaption')?.textContent?.replace(/\s+/g, ' ').trim();
  if (caption && !context.text) context.text = caption.slice(0, 2000);
  return context;
}
