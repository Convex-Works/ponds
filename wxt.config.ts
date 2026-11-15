import { defineConfig, type WxtViteConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

// ── ONNX Runtime files (embedding) ──
// MV3 forbids remotely hosted code, so ONNX Runtime's WASM and its loader ship
// inside the extension under /ort/ (see src/shared/model.ts). They come from
// the exact onnxruntime-web that Transformers.js depends on.
const ortRequire = createRequire(realpathSync(resolve('node_modules/@huggingface/transformers/package.json')));
const ORT_FILES = ['ort-wasm-simd-threaded.asyncify.wasm', 'ort-wasm-simd-threaded.asyncify.mjs'];

/**
 * - Transformers.js defaults ONNX Runtime's WASM path to jsDelivr. We set the
 *   paths at runtime; this also rewrites the default to the shipped copy so
 *   no CDN URL is left in the bundle.
 * - ONNX Runtime's fallback `new URL("ort-wasm-….wasm", import.meta.url)` makes
 *   Vite emit a second, hashed 27 MB copy; hide it from Vite (same value at
 *   runtime, never used since the paths are set).
 * The build fails if a CDN URL or a second WASM copy shows up.
 */
type VitePlugin = Extract<NonNullable<WxtViteConfig['plugins']>[number], { name: string }>;

function ortWithoutCdn(): VitePlugin {
  const cdn = /`https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\$\{[^}`]*\}\/dist\/`/g;
  const wasmUrl = /new URL\(("ort-wasm[^"]*\.wasm"),\s*import\.meta\.url\)/g;
  return {
    name: 'ponds:ort-without-cdn',
    transform(code, id) {
      if (id.includes('@huggingface') && code.includes('cdn.jsdelivr.net')) {
        return { code: code.replace(cdn, '"/ort/"'), map: null };
      }
      if (id.includes('onnxruntime-web') && code.includes('ort-wasm')) {
        return { code: code.replace(wasmUrl, 'new URL($1, import.meta["url"])'), map: null };
      }
      return null;
    },
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type === 'asset' && /ort-wasm.*\.wasm$/.test(file.fileName)) {
          this.error(`${file.fileName}: ONNX Runtime WASM bundled twice (it ships in /ort/)`);
        }
        const text = file.type === 'chunk' ? file.code : typeof file.source === 'string' ? file.source : '';
        if (text.includes('cdn.jsdelivr.net')) this.error(`${file.fileName} references cdn.jsdelivr.net (remote code)`);
      }
    },
  };
}

// WXT_OUT lets parallel builds write to separate folders.
export default defineConfig({
  srcDir: 'src',
  outDir: process.env.WXT_OUT ?? '.output',
  modules: ['@wxt-dev/module-svelte'],
  vite: () => ({
    plugins: [tailwindcss(), ortWithoutCdn()],
  }),
  hooks: {
    'build:publicAssets': (_wxt, files) => {
      for (const name of ORT_FILES) {
        files.push({ absoluteSrc: ortRequire.resolve(`onnxruntime-web/${name}`), relativeDest: `ort/${name}` });
      }
    },
  },
  manifest: {
    name: 'Ponds',
    description: 'Clip anything on the web into a private visual library you can search by meaning.',
    minimum_chrome_version: '124',
    // `favicon` reads Chrome's local favicon cache, so the library never fetches from the source site.
    permissions: ['activeTab', 'scripting', 'storage', 'unlimitedStorage', 'offscreen', 'favicon', 'contextMenus', 'alarms'],
    // Asked for only when an X feature is turned on (src/background/x.ts); the install shows no site access.
    optional_host_permissions: ['https://x.com/*', 'https://pbs.twimg.com/*'],
    // Asked for only when recording is turned on in the options page (src/recording/).
    optional_permissions: ['tabCapture'],
    // End-to-end test builds only: automation can't press the shortcut that grants activeTab.
    ...(process.env.PONDS_E2E ? { host_permissions: ['<all_urls>'] } : {}),
    commands: {
      'start-selection': {
        suggested_key: { default: 'Ctrl+Period', mac: 'MacCtrl+Period' },
        description: 'Select something on the page to clip',
      },
    },
    content_security_policy: {
      // ONNX Runtime compiles WebAssembly; it ships inside the extension.
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
  },
});
