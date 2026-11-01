// Points Transformers.js and ONNX Runtime at the right places for an MV3
// extension: model weights from MODEL_HOST (cached with the Cache API in the
// extension's origin), ONNX Runtime's WASM from inside the extension. MV3
// forbids remotely hosted code, so the jsDelivr default must never be used
// (wxt.config.ts also strips it from the bundle).

import { env } from '@huggingface/transformers';
import { browser, type PublicPath } from 'wxt/browser';
import { MODEL_HOST, MODEL_PATH_TEMPLATE, ORT_DIR, ORT_WASM_FILES } from '@/shared/model';

let configured = false;

export function configureRuntime(): void {
  if (configured) return;
  configured = true;

  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.remoteHost = MODEL_HOST;
  env.remotePathTemplate = MODEL_PATH_TEMPLATE;
  env.useBrowserCache = true;
  // The WASM ships with the extension; copying it into the Cache API would only duplicate 27 MB.
  env.useWasmCache = false;

  const wasm = env.backends.onnx.wasm;
  if (!wasm) throw new Error('ONNX Runtime WASM backend missing');
  // Copied in by a build hook, so they're not in WXT's generated PublicPath list.
  const url = (file: string) => browser.runtime.getURL(`${ORT_DIR}${file}` as PublicPath);
  wasm.wasmPaths = { mjs: url(ORT_WASM_FILES.mjs), wasm: url(ORT_WASM_FILES.wasm) };
  // Extension pages aren't cross-origin isolated: no SharedArrayBuffer, so no WASM threads.
  wasm.numThreads = 1;
  wasm.proxy = false;
}
