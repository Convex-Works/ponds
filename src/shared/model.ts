// Which embedding model Ponds runs, where it comes from, and how it is
// identified on stored vectors. Plain constants: safe to import anywhere
// (no Transformers.js here).

/** EmbeddingGemma 2 (740M, text + image + video + audio into one 768-d space). Ponds uses text and vision. */
export const MODEL_ID = 'onnx-community/embeddinggemma-2-ONNX';

/**
 * Pinned commit of the model repo (2026-10-06), never `main`, so weights and
 * vectors stay comparable across installs.
 */
export const MODEL_REVISION = 'daa72c51243991dfcaf9f9137d2c573d8f7790c0';

/**
 * Where the weights are downloaded from: Transformers.js `env.remoteHost`,
 * with files at `{MODEL_HOST}{MODEL_PATH_TEMPLATE}{file}` (e.g.
 * `onnx/model_fp16.onnx_data`).
 *
 * Release step: point this at the repo's GitHub Releases. Release assets
 * are flat (no `onnx/` folder), so that move also needs the template changed
 * and the files renamed on upload, or an `env.fetch` that maps paths to
 * asset names.
 */
export const MODEL_HOST = 'https://huggingface.co/';
export const MODEL_PATH_TEMPLATE = '{model}/resolve/{revision}/';

/**
 * Weight precision. Picked per device in `pickDtype`.
 *
 * Sizes for the text model + vision encoder (the audio encoder is not
 * loaded), from the pinned revision:
 *
 * | dtype   | text    | vision  | total   | worst cosine to fp32 |
 * |---------|---------|---------|---------|----------------------|
 * | fp16    | 542 MB  | 336 MB  | ~880 MB | 0.9998               |
 * | q8      | 314 MB  | 195 MB  | ~510 MB | 0.9997               |
 * | q4      | 174 MB  | 109 MB  | ~285 MB | 0.975 (text 0.988)   |
 * | q4f16   | 157 MB  |  98 MB  | ~255 MB | 0.975 (text 0.988)   |
 *
 * fp16 is the default: practically lossless, and the ~900 MB download
 * matches what onboarding promises ("up to 900 MB"). It needs the adapter's
 * `shader-f16` feature. Without it we use q4: q8 relies on integer
 * MatMul ops that the WebGPU execution provider does not run well, and fp32
 * would be a 1.7 GB download. Note: the model card warns against *PyTorch*
 * float16 (NaN/degraded output); the ONNX fp16 export was measured at 0.9998
 * cosine to fp32, and every vector is checked for NaN before it is stored.
 */
export type ModelDtype = 'fp16' | 'q4';

export function pickDtype(hasShaderF16: boolean): ModelDtype {
  return hasShaderF16 ? 'fp16' : 'q4';
}

/**
 * Bytes to download per dtype (text model + vision encoder + tokenizer and
 * configs). Used as the progress total so the bar doesn't jump back as new
 * files start.
 */
export const MODEL_DOWNLOAD_BYTES: Record<ModelDtype, number> = {
  // model_fp16.onnx(+_data) + vision_encoder_fp16.onnx(+_data) + tokenizer.json + configs
  fp16: 425_780 + 542_085_120 + 112_253 + 335_513_088 + 32_170_510 + 10_000,
  q4: 490_742 + 174_028_800 + 159_400 + 108_957_696 + 32_170_510 + 10_000,
};

/** Output size. MRL would allow 512/256/128, but at a few thousand items full size is cheap. */
export const EMBEDDING_DIM = 768;

/**
 * Vision soft tokens per image (70, 140, 280, 560 or 1120). 280 is the
 * model's default. Each image costs this many tokens, and on WebGPU a batch
 * must stay under ~2,700 tokens (ORT dispatch limit), so image + text fits.
 */
export const IMAGE_SOFT_TOKENS = 280;

/**
 * Frames the model sees of a video clip, spread across it. Each costs the
 * video processor's 140 soft tokens plus 2, so the visual vector's 16 frames
 * (~2,270 tokens) and the meaning vector's 6 with up to ~1,500 text tokens
 * both stay under the ~2,700 a WebGPU batch takes. The 6 are drawn from the 16.
 */
export const VIDEO_FRAMES = { visual: 16, meaning: 6 } as const;

/**
 * Identifies the vectors a model setup produces, stored as
 * `Item.embedding.model` and `ItemVectors.model`. Items whose key differs from
 * the running one are re-embedded.
 */
export function modelKey(dtype: ModelDtype): string {
  return `${MODEL_ID}@${MODEL_REVISION}#${dtype}`;
}

/** Shipped ONNX Runtime files, copied into the extension at build time (see wxt.config.ts). */
export const ORT_DIR = '/ort/';
export const ORT_WASM_FILES = {
  mjs: 'ort-wasm-simd-threaded.asyncify.mjs',
  wasm: 'ort-wasm-simd-threaded.asyncify.wasm',
} as const;
