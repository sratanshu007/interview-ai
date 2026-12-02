// Vite also emits a hashed copy of the onnxruntime wasm that is only a fallback when
// `wasmPaths` is unset. The app serves the runtime from /ort/, so drop the 21 MB duplicate.
import { readdirSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const assets = resolve(dirname(fileURLToPath(import.meta.url)), '../dist/renderer/assets');
for (const f of readdirSync(assets)) {
  if (f.endsWith('.wasm')) {
    rmSync(resolve(assets, f));
    console.log('pruned duplicate', f);
  }
}
