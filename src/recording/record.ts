// Recording an area of a tab, in the offscreen document. The background gets
// a tabCapture stream id; here the tab's frames are cropped to the area,
// encoded to MP4 (shared/video.ts) and, on stop, queued as a `recording` clip
// (a Blob can't be sent back to the background). One recording at a time.
// Every VideoFrame is closed as soon as it has been used.

import { addToOutbox } from '@/background/capture/outbox';
import { emit, type RequestMessage, type SaveResult } from '@/shared/messages';
import { DISPLAY_MAX_EDGE, MAX_RECORDING_SECONDS, MAX_VIDEO_BYTES, fitWithin } from '@/shared/media';
import { mp4Writer } from '@/shared/video';
import { kickVault } from '@/vault/service';
import { frameCrop } from './area';

/** In case the selector's stop never comes (its page went away): a little after it would have stopped. */
const SAFETY_MS = (MAX_RECORDING_SECONDS + 5) * 1000;
const FRAME_RATE = 30;

interface Recording {
  tabId: number;
  done: boolean;
  stop(save: boolean): Promise<SaveResult>;
}

let current: Recording | undefined;

export async function startRecording(message: RequestMessage<'record/start'>): Promise<SaveResult> {
  if (current && !current.done) return { ok: false, error: 'Ponds is already recording another tab.' };
  let track: MediaStreamTrack | undefined;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: message.streamId,
          maxWidth: message.size.width,
          maxHeight: message.size.height,
          maxFrameRate: FRAME_RATE,
        },
      },
    });
    track = stream.getVideoTracks()[0];
  } catch (error) {
    console.warn('[ponds] tab capture failed', error);
  }
  if (!track) return { ok: false, error: "Couldn't record this tab. Try again." };
  current = record(track, message);
  return { ok: true, id: message.draft.id };
}

export function stopRecording(tabId: number, save: boolean): Promise<SaveResult> {
  if (current?.tabId !== tabId) return Promise.resolve({ ok: false, error: 'The recording had already ended.' });
  return current.stop(save);
}

function record(track: MediaStreamTrack, { tabId, area, viewport, draft }: RequestMessage<'record/start'>): Recording {
  let stop: (save: boolean) => void = () => {};
  const stopped = new Promise<boolean>((resolve) => (stop = resolve));
  const ended = () => {
    stop(true);
    void result.then((outcome) => emit('event/recording-ended', { tabId, result: outcome }));
  };
  const safety = setTimeout(ended, SAFETY_MS);
  // The tab closed, or sharing was stopped from Chrome's own bar: keep what there
  // is, and tell the selector, which still shows a recording. (`stop()` on our
  // side doesn't fire `ended`.)
  track.addEventListener(
    'ended',
    ended,
    { once: true },
  );

  const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
  const writer = mp4Writer();
  let size: { width: number; height: number } | undefined;
  let poster: Promise<Blob | undefined> | undefined;
  let start = 0;
  /** The newest frame, written once the next one says how long it lasted (a still page sends few). */
  let held: { frame: VideoFrame; time: number; at: number } | undefined;

  const pumped = (async () => {
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      const frame = read.value;
      const crop = frameCrop(area, viewport, frame.visibleRect ?? { x: 0, y: 0, width: frame.codedWidth, height: frame.codedHeight });
      let cropped: VideoFrame | undefined;
      try {
        if (crop) cropped = new VideoFrame(frame, { visibleRect: crop, displayWidth: crop.width, displayHeight: crop.height });
      } finally {
        frame.close();
      }
      if (!cropped) continue;
      if (!size) {
        size = { width: cropped.displayWidth, height: cropped.displayHeight };
        start = cropped.timestamp;
        poster = still(cropped);
      }
      const time = (cropped.timestamp - start) / 1e6;
      if (held && time <= held.time) {
        cropped.close();
        continue;
      }
      const previous = held;
      held = { frame: cropped, time, at: performance.now() };
      if (previous) await writer.add(previous.frame, previous.time, time - previous.time);
    }
  })().then(
    () => undefined,
    (error: unknown) => ({ error }),
  );

  const result = stopped.then(async (save): Promise<SaveResult> => {
    clearTimeout(safety);
    track.stop();
    if (save) emit('event/recording-stopped', { tabId });
    await reader.cancel().catch(() => {});
    let written = false;
    try {
      const failed = await pumped;
      if (failed) throw failed.error;
      if (!save) return { ok: false, error: 'Discarded.' };
      if (!held || !size) return { ok: false, error: 'Nothing was recorded. Try again.' };
      const last = held;
      held = undefined;
      const lasted = Math.max((performance.now() - last.at) / 1000, 1 / FRAME_RATE);
      await writer.add(last.frame, last.time, lasted);
      const blob = await writer.finish();
      written = true;
      // A scan would skip it, so it would vanish from the library.
      if (blob.size > MAX_VIDEO_BYTES) return { ok: false, error: 'The recording is over 100 MB. Record a smaller area or a shorter moment.' };
      const image = await poster;
      const clip = await addToOutbox(draft, { blob, ...size, duration: last.time + lasted, poster: image }, kickVault);
      return { ok: true, id: clip.id };
    } catch (error) {
      console.warn('[ponds] recording failed', draft.id, error);
      return { ok: false, error: "Couldn't save the recording. Try again." };
    } finally {
      held?.frame.close();
      if (!written) await writer.cancel().catch(() => {});
      recording.done = true;
    }
  });

  const recording: Recording = {
    tabId,
    done: false,
    stop(save) {
      stop(save);
      return result;
    },
  };
  return recording;
}

/** A WebP of the frame for the grid; none when it can't be drawn (the writer makes one from the file). */
function still(frame: VideoFrame): Promise<Blob | undefined> {
  try {
    const { width, height } = fitWithin(frame.displayWidth, frame.displayHeight, DISPLAY_MAX_EDGE);
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d')!.drawImage(frame, 0, 0, width, height);
    return canvas.convertToBlob({ type: 'image/webp', quality: 0.9 }).catch(() => undefined);
  } catch {
    return Promise.resolve(undefined);
  }
}
