import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

// WXT_OUT lets parallel builds write to separate folders.
export default defineConfig({
  srcDir: 'src',
  outDir: process.env.WXT_OUT ?? '.output',
  modules: ['@wxt-dev/module-svelte'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'Ponds',
    description: 'Clip anything on the web into a private visual library you can search by meaning.',
    minimum_chrome_version: '124',
    permissions: ['activeTab', 'scripting', 'storage', 'unlimitedStorage', 'offscreen'],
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
