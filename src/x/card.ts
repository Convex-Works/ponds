// The image for a post with no pictures: every clip is an image, so its text
// is drawn on a plain card. Runs in the service worker.

import type { XPost } from './timeline';

const WIDTH = 1200;
const PADDING = 88;
const TEXT_SIZE = 44;
const LINE_HEIGHT = 62;
const BYLINE_HEIGHT = 96;
const MAX_LINES = 18;
const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Greedy line breaking that keeps the post's own line breaks. A last line that was cut ends in `…`. */
export function wrapLines(text: string, fits: (line: string) => boolean, maxLines: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const joined = line ? `${line} ${word}` : word;
      if (fits(joined)) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      // A word wider than the card (usually a link) breaks anywhere.
      for (const char of word) {
        if (line && !fits(line + char)) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    lines.push(line);
  }
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = `${Array.from(kept[maxLines - 1]!).slice(0, -2).join('').trimEnd()}…`;
  return kept;
}

export async function renderCard(post: XPost): Promise<{ blob: Blob; width: number; height: number }> {
  const context = new OffscreenCanvas(1, 1).getContext('2d');
  if (!context) throw new Error('No 2D canvas in the background worker');
  const textWidth = WIDTH - PADDING * 2;
  context.font = `${TEXT_SIZE}px ${FONT}`;
  const lines = wrapLines(post.text, (line) => context.measureText(line).width <= textWidth, MAX_LINES);
  const height = PADDING * 2 + BYLINE_HEIGHT + lines.length * LINE_HEIGHT;

  const canvas = new OffscreenCanvas(WIDTH, height);
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, WIDTH, height);
  c.textBaseline = 'top';
  c.fillStyle = '#6b6b6b';
  c.font = `30px ${FONT}`;
  c.fillText(`${post.name} @${post.handle}`, PADDING, PADDING, textWidth);
  c.fillStyle = '#111111';
  c.font = `${TEXT_SIZE}px ${FONT}`;
  lines.forEach((line, i) => c.fillText(line, PADDING, PADDING + BYLINE_HEIGHT + i * LINE_HEIGHT));
  return { blob: await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 }), width: WIDTH, height };
}
