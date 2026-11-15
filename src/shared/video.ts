// Reading video files, the one module that imports Mediabunny: a video's
// size and length, its poster and frames for the model. Ponds never writes or
// changes a video here. `probeVideo` only reads the container and works
// anywhere; `videoPoster` and `videoFrames` decode with WebCodecs, which the
// background worker doesn't have, so they run in the offscreen document and
// extension pages.

import { BlobSource, CanvasSink, Input, MP4, QTFF, WEBM, type InputVideoTrack } from 'mediabunny';
import { DISPLAY_MAX_EDGE, fitWithin } from './media';

/** Frames for the model are scaled down to this: its processor resizes them anyway. */
const FRAME_MAX_EDGE = 768;

/** Opens `blob`'s first video track for `use`, and frees the input (and any decoder) after. */
async function withTrack<T>(blob: Blob, use: (track: InputVideoTrack) => Promise<T>): Promise<T> {
  const input = new Input({ source: new BlobSource(blob), formats: [MP4, QTFF, WEBM] });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('No video track');
    return await use(track);
  } finally {
    input.dispose();
  }
}

/** Where the track's frames start and how long they run, in seconds. */
async function span(track: InputVideoTrack): Promise<{ start: number; duration: number }> {
  const start = await track.getFirstTimestamp();
  return { start, duration: (await track.computeDuration()) - start };
}

/** Display size (rotation applied) and length in seconds. Throws when it isn't a video Ponds can read. */
export function probeVideo(blob: Blob): Promise<{ width: number; height: number; duration: number }> {
  return withTrack(blob, async (track) => {
    const width = await track.getDisplayWidth();
    const height = await track.getDisplayHeight();
    const { duration } = await span(track);
    if (!width || !height || !(duration > 0)) throw new Error('Not a playable video');
    return { width, height, duration };
  });
}

/** Draws the frame at each of `times` (seconds), longest edge at most `maxEdge`, and hands it to `take`. The sink closes every sample it decodes. */
async function drawFrames(
  track: InputVideoTrack,
  maxEdge: number,
  times: number[],
  take: (canvas: OffscreenCanvas, context: OffscreenCanvasRenderingContext2D) => void | Promise<void>,
): Promise<void> {
  const { width, height } = fitWithin(await track.getDisplayWidth(), await track.getDisplayHeight(), maxEdge);
  const sink = new CanvasSink(track, { width, height, fit: 'fill' });
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  for await (const frame of sink.canvasesAtTimestamps(times)) {
    if (!frame) continue; // before the first frame
    context.drawImage(frame.canvas, 0, 0);
    await take(canvas, context);
  }
}

/** A WebP still for the grid, longest edge at most DISPLAY_MAX_EDGE: the frame 10% in, past any fade from black. */
export function videoPoster(blob: Blob): Promise<Blob> {
  return withTrack(blob, async (track) => {
    const { start, duration } = await span(track);
    let poster: Blob | undefined;
    await drawFrames(track, DISPLAY_MAX_EDGE, [start + duration * 0.1], async (canvas) => {
      poster = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
    });
    if (!poster) throw new Error('No frame to show');
    return poster;
  });
}

/** `count` frames spread evenly across the video, scaled down for the model. Throws when none can be decoded. */
export function videoFrames(blob: Blob, count: number): Promise<ImageData[]> {
  return withTrack(blob, async (track) => {
    const { start, duration } = await span(track);
    const times = Array.from({ length: count }, (_, i) => start + ((i + 0.5) / count) * duration);
    const frames: ImageData[] = [];
    await drawFrames(track, FRAME_MAX_EDGE, times, (canvas, context) => {
      frames.push(context.getImageData(0, 0, canvas.width, canvas.height));
    });
    if (!frames.length) throw new Error('No frames could be decoded');
    return frames;
  });
}
