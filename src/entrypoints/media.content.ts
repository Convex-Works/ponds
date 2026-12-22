// Injected by "Save Image to Ponds" and "Save Video to Ponds" (context menu,
// which grants activeTab). The background first sets `window.__pondsMedia`
// to the URL the menu reported and which kind it is. Finds that image or
// video on the page, describes it, asks the background to save it, then
// shows the note panel.

import { saveMedia, visibleRect } from '@/selector/media';

declare global {
  interface Window {
    __pondsMedia?: { src: string; kind: 'image' | 'video' };
  }
}

export default defineContentScript({
  registration: 'runtime',
  noScriptStartedPostMessage: true,
  async main(): Promise<void> {
    const media = window.__pondsMedia;
    window.__pondsMedia = undefined;
    if (!media) return;
    const { src, kind } = media;
    const element = findMedia(src, kind === 'image' ? [...document.images] : [...document.getElementsByTagName('video')]);
    await saveMedia(kind, src, element);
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
