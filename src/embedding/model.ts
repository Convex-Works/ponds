// Loads EmbeddingGemma 2 on WebGPU and turns images, videos and text into
// vectors. Runs in the offscreen document. One model instance, loaded once.
//
// Transformers.js API (4.3.x, EmbeddingGemma2Processor / EmbeddingGemma2Model):
//   processor(text | text[] | null, images?, audio?, videos?) → model inputs
//   (await model(inputs)).sentence_embedding → Tensor [batch, 768], mean-pooled, L2-normalised
//   image alone:      processor(null, [[image]])
//   image + text:     processor(['… <|image|> …'], [[image]])
//   video alone:      processor(null, null, null, [video])     (RawVideo of RawImage frames)
//   video + text:     processor(['… <|video|> …'], null, null, [video])
//   text only:        processor(['task: search result | query: …'])

import {
  AutoConfig,
  AutoModel,
  AutoProcessor,
  ModelRegistry,
  RawImage,
  RawVideo,
  type PreTrainedModel,
  type Processor,
  type ProgressInfo,
  type Tensor,
} from '@huggingface/transformers';
import type { ModelStatus } from '@/shared/messages';
import {
  EMBEDDING_DIM,
  IMAGE_SOFT_TOKENS,
  MODEL_DOWNLOAD_BYTES,
  MODEL_ID,
  MODEL_REVISION,
  modelKey,
  pickDtype,
  VIDEO_FRAMES,
  type ModelDtype,
} from '@/shared/model';
import { isVideoClip } from '@/shared/clip';
import { videoFrames } from '@/shared/video';
import { configureRuntime } from './runtime';
import { meaningPrompt, queryPrompt } from './input';
import type { Clip } from '@/shared/types';

interface Loaded {
  model: PreTrainedModel;
  processor: Processor;
  dtype: ModelDtype;
  key: string;
}

/** Thrown when the model isn't usable right now (no WebGPU, still downloading, failed). */
export class ModelUnavailable extends Error {}

const PROGRESS_INTERVAL_MS = 250;
const RETRY_DELAYS_MS = [2_000, 10_000, 30_000];

let status: ModelStatus = { state: 'idle' };
let loading: Promise<Loaded> | undefined;
let loaded: Loaded | undefined;
const listeners = new Set<(status: ModelStatus) => void>();

export function getStatus(): ModelStatus {
  return status;
}

/** Called on every state change and (throttled) download progress. */
export function onStatus(listener: (status: ModelStatus) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setStatus(next: ModelStatus): void {
  status = next;
  for (const listener of listeners) listener(next);
}

/** Key of the running model setup, once loaded. */
export function currentModelKey(): string | undefined {
  return loaded?.key;
}

/** Starts loading if idle or failed. Returns the status right away. */
export function startLoad(): ModelStatus {
  if (!loading && (status.state === 'idle' || status.state === 'error')) {
    loading = load().catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
    loading.catch(() => {}); // state carries the error
  }
  return status;
}

/**
 * Resolves with the loaded model, loading it if needed. With
 * `waitForDownload: false` (search queries), throws instead of waiting
 * minutes for a first download; the download carries on.
 */
async function ensureLoaded(waitForDownload: boolean): Promise<Loaded> {
  if (loaded) return loaded;
  startLoad();
  if (!loading) throw new ModelUnavailable(status.error ?? `Model ${status.state}`);
  if (!waitForDownload) {
    // Let load() get past the GPU and cache checks before deciding.
    await Promise.race([loading.catch(() => {}), until((s) => s.state !== 'idle' && s.state !== 'error')]);
    if (status.state === 'downloading') throw new ModelUnavailable('Model is still downloading');
  }
  try {
    return await loading;
  } catch (error) {
    throw new ModelUnavailable(errorMessage(error));
  }
}

function until(test: (status: ModelStatus) => boolean): Promise<void> {
  if (test(status)) return Promise.resolve();
  return new Promise((resolve) => {
    const off = onStatus((s) => {
      if (test(s)) {
        off();
        resolve();
      }
    });
  });
}

async function load(): Promise<Loaded> {
  configureRuntime();

  // Alpha has no mode without embeddings and no WASM fallback: without a
  // WebGPU adapter the UI warns instead.
  const gpu = await detectWebGpu();
  if (!gpu) {
    setStatus({ state: 'unsupported', error: 'WebGPU is not available in this browser.' });
    throw new ModelUnavailable('WebGPU unavailable');
  }
  const dtype = pickDtype(gpu.shaderF16);

  for (let attempt = 0; ; attempt++) {
    try {
      const result = await loadOnce(dtype);
      loaded = result;
      setStatus({ state: 'ready' });
      return result;
    } catch (error) {
      const delay = RETRY_DELAYS_MS[attempt];
      // Retry interrupted downloads (finished files stay cached, so a retry resumes per file).
      if (delay !== undefined && status.state === 'downloading' && isNetworkError(error)) {
        console.warn('[ponds] model download interrupted, retrying', error);
        await sleep(delay);
        continue;
      }
      console.error('[ponds] model load failed', error);
      setStatus({ state: 'error', error: errorMessage(error) });
      throw error;
    }
  }
}

async function loadOnce(dtype: ModelDtype): Promise<Loaded> {
  const revision = MODEL_REVISION;
  const config = await AutoConfig.from_pretrained(MODEL_ID, { revision });
  // Text + vision only: skip the 590 MB audio encoder.
  (config as unknown as { audio_config: unknown }).audio_config = null;

  const cached = await ModelRegistry.is_cached(MODEL_ID, { revision, config, dtype, device: 'webgpu' }).catch(
    () => false,
  );

  const progress = new ProgressTracker(dtype, (p) => {
    if (status.state === 'downloading') setStatus({ state: 'downloading', progress: p });
  });
  setStatus(cached ? { state: 'loading' } : { state: 'downloading', progress: { loaded: 0, total: progress.expected } });
  const progress_callback = (info: ProgressInfo) => {
    if (cached || status.state !== 'downloading') return;
    if (progress.update(info)) setStatus({ state: 'loading' });
  };

  const [processor, model] = await Promise.all([
    AutoProcessor.from_pretrained(MODEL_ID, { revision, progress_callback }),
    AutoModel.from_pretrained(MODEL_ID, { revision, config, dtype, device: 'webgpu', progress_callback }),
  ]);
  progress.stop();
  if (status.state === 'downloading') setStatus({ state: 'loading' });

  const imageProcessor = processor.image_processor as { max_soft_tokens?: number } | undefined;
  if (imageProcessor) imageProcessor.max_soft_tokens = IMAGE_SOFT_TOKENS;

  return { model, processor, dtype, key: modelKey(dtype) };
}

/**
 * Sums bytes across files. Uses the known download size as the total so the
 * bar doesn't move backwards as files start. Returns true once the big
 * weight files are all in (compiling on the GPU comes next).
 */
class ProgressTracker {
  readonly expected: number;
  private files = new Map<string, { loaded: number; total: number }>();
  private done = new Set<string>();
  private last = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private dtype: ModelDtype,
    private report: (progress: { loaded: number; total: number }) => void,
  ) {
    this.expected = MODEL_DOWNLOAD_BYTES[dtype];
  }

  update(info: ProgressInfo): boolean {
    if (info.status === 'progress') {
      this.files.set(info.file, { loaded: info.loaded, total: info.total });
      this.throttledReport();
    } else if (info.status === 'done') {
      this.done.add(info.file);
      const suffix = this.dtype === 'fp16' ? '_fp16' : '_q4';
      if (this.done.has(`onnx/model${suffix}.onnx_data`) && this.done.has(`onnx/vision_encoder${suffix}.onnx_data`)) {
        this.stop();
        return true;
      }
    }
    return false;
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private throttledReport(): void {
    if (this.timer) return;
    const wait = Math.max(0, this.last + PROGRESS_INTERVAL_MS - Date.now());
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.last = Date.now();
      let loaded = 0;
      let total = 0;
      for (const file of this.files.values()) {
        loaded += file.loaded;
        total += file.total;
      }
      this.report({ loaded, total: Math.max(total, this.expected) });
    }, wait);
  }
}

async function detectWebGpu(): Promise<{ shaderF16: boolean } | null> {
  if (typeof navigator === 'undefined' || !navigator.gpu) return null;
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    return adapter ? { shaderF16: adapter.features.has('shader-f16') } : null;
  } catch {
    return null;
  }
}

// ── embedding ──

export interface ClipEmbedding {
  /** The model setup that made the vectors (see currentModelKey). */
  key: string;
  visual: Float32Array;
  meaning: Float32Array;
}

/** Both vectors for a clip: its image or video alone, and with its text. `media` is the clip's file. Loads the model if needed. */
export async function embedItem(clip: Clip, media: Blob): Promise<ClipEmbedding> {
  const { key } = await ensureLoaded(true);
  if (isVideoClip(clip)) {
    const frames = (await videoFrames(media, VIDEO_FRAMES.visual)).map((f) => new RawImage(f.data, f.width, f.height, 4));
    const n = Math.min(VIDEO_FRAMES.meaning, frames.length);
    const fewer = Array.from({ length: n }, (_, i) => frames[Math.round((i * (frames.length - 1)) / Math.max(1, n - 1))]!);
    const duration = clip.media.duration ?? 0;
    const visual = await run(null, new RawVideo(frames, duration));
    const meaning = await run(meaningPrompt(clip), new RawVideo(fewer, duration));
    return { key, visual, meaning };
  }
  const image = await RawImage.fromBlob(media);
  const visual = await run(null, image);
  const meaning = await run(meaningPrompt(clip), image);
  return { key, visual, meaning };
}

const queryCache = new Map<string, Float32Array>();
const QUERY_CACHE_SIZE = 64;

/** A search query in the meaning space. Throws ModelUnavailable if the model isn't ready (no waiting on downloads). */
export async function embedQuery(query: string): Promise<Float32Array> {
  const text = queryPrompt(query);
  const hit = queryCache.get(text);
  if (hit) return hit;
  await ensureLoaded(false);
  const vector = await run(text, null);
  queryCache.set(text, vector);
  if (queryCache.size > QUERY_CACHE_SIZE) queryCache.delete(queryCache.keys().next().value!);
  return vector;
}

async function run(text: string | null, media: RawImage | RawVideo | null): Promise<Float32Array> {
  const { model, processor } = await ensureLoaded(true);
  const texts = text === null ? null : [text];
  const inputs =
    media instanceof RawVideo
      ? await processor(texts, null, null, [media])
      : media
        ? await processor(texts, [[media]])
        : await processor(texts);
  const output = await model(inputs);
  const tensor = output.sentence_embedding as Tensor;
  const data = tensor.type === 'float32' ? tensor.data : tensor.to('float32').data;
  return normalise(Float32Array.from(data as ArrayLike<number>));
}

/** L2-normalises in place. Throws on NaN/zero output (e.g. fp16 overflow) so bad vectors are never stored. */
export function normalise(vector: Float32Array): Float32Array {
  if (vector.length !== EMBEDDING_DIM) throw new Error(`Expected ${EMBEDDING_DIM} dimensions, got ${vector.length}`);
  let sum = 0;
  for (let i = 0; i < vector.length; i++) sum += vector[i]! * vector[i]!;
  const norm = Math.sqrt(sum);
  if (!Number.isFinite(norm) || norm < 1e-6) throw new Error('Model returned an invalid embedding');
  for (let i = 0; i < vector.length; i++) vector[i] = vector[i]! / norm;
  return vector;
}

// ── helpers ──

function isNetworkError(error: unknown): boolean {
  const message = errorMessage(error);
  return error instanceof TypeError || /network|fetch|failed to fetch|aborted|ERR_/i.test(message);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
