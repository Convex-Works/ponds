// Injected by "Save Image to Ponds" and "Save Video to Ponds" (context menu,
// which grants activeTab). The background first sets `window.__pondsMedia`
// to the URL the menu reported and which kind it is. Finds that image or
// video on the page, describes it, asks the background to save it, then
// shows the note panel.

import { elementAnchor, elementContext } from '@/selector/context';
import { showNotePanel, type NotePanel } from '@/selector/note-panel';
import { request } from '@/shared/messages';
import { LONG_VIDEO_SECONDS, LONG_VIDEO_WARNING } from '@/shared/media';
import type { ElementContext, Rect } from '@/shared/types';

declare global {
  interface Window {
    __pondsMedia?: { src: string; kind: 'image' | 'video' };
    __pondsNotePanel?: NotePanel;
  }
}

const RECORD_INSTEAD = 'To keep it, pick it with the Ponds shortcut and press Record.';

export default defineContentScript({
  registration: 'runtime',
  noScriptStartedPostMessage: true,
  async main(): Promise<void> {
    const media = window.__pondsMedia;
    window.__pondsMedia = undefined;
    if (!media) return;
    const { src, kind } = media;
    window.__pondsNotePanel?.destroy();

    const element = findMedia(src, kind === 'image' ? [...document.images] : [...document.getElementsByTagName('video')]);
    const rect = element ? visibleRect(element) : null;
    const context = element ? mediaContext(element) : { kind, label: kind, text: '', headings: [] };
    const duration = element instanceof HTMLVideoElement ? element.duration : NaN;

    const panel = showNotePanel(
      rect,
      { kind, ...(duration > LONG_VIDEO_SECONDS ? { warning: LONG_VIDEO_WARNING } : {}) },
      () => {
        if (window.__pondsNotePanel === panel) window.__pondsNotePanel = undefined;
      },
    );
    window.__pondsNotePanel = panel;

    const described = {
      to: 'background' as const,
      src,
      rect,
      viewport: { width: innerWidth, height: innerHeight },
      context,
      ...(element ? { anchor: elementAnchor(element) } : {}),
    };
    try {
      if (kind === 'image') {
        const result = await request('capture/image', described);
        if (result?.ok) panel.saved(result.id);
        else panel.failed(result?.error ?? "Couldn't save. Try again.");
        return;
      }
      if (!/^https?:/i.test(src)) return panel.failed(`This video streams, so there's no file to save. ${RECORD_INSTEAD}`);
      const started = await request('capture/video', { ...described, note: '' });
      if (!started?.ok) return panel.failed(started?.error ?? "Couldn't save. Try again.");
      panel.saving(started.id);
      const result = await request('clip/saving', { to: 'background', id: started.id });
      if (result?.ok) panel.saved(result.id);
      else panel.failed(result ? `${result.error} ${RECORD_INSTEAD}` : "Couldn't save. Try again.");
    } catch (error) {
      panel.failed(/context invalidated/i.test(String(error)) ? 'Ponds was updated. Reload the page.' : "Couldn't reach Ponds. Try again.");
    }
  },
});

/** The element the menu was opened on: the visible one with that source, largest on screen first. */
function findMedia(src: string, candidates: (HTMLImageElement | HTMLVideoElement)[]): HTMLImageElement | HTMLVideoElement | undefined {
  let best: { element: HTMLImageElement | HTMLVideoElement; area: number } | undefined;
  for (const element of candidates) {
    if (element.currentSrc !== src && element.src !== src) continue;
    const r = visibleRect(element);
    const area = r ? r.width * r.height : 0;
    if (!best || area > best.area) best = { element, area };
  }
  return best?.element;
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

/** The element's context, plus the caption of the figure it sits in (an image or video has no text of its own). */
function mediaContext(element: Element): ElementContext {
  const context = elementContext(element);
  const caption = element.closest('figure')?.querySelector('figcaption')?.textContent?.replace(/\s+/g, ' ').trim();
  if (caption && !context.text) context.text = caption.slice(0, 2000);
  return context;
}
