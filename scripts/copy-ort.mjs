// Copies the onnxruntime-web WASM runtime next to the renderer so Whisper works offline
// (otherwise onnxruntime-web would fetch it from a CDN, which the app's CSP forbids).
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'node_modules/onnxruntime-web/dist');
const dst = resolve(root, 'src/renderer/public/ort');
mkdirSync(dst, { recursive: true });
for (const f of ['ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  const from = resolve(src, f);
  if (!existsSync(from)) throw new Error(`Missing ${from} - run npm install`);
  copyFileSync(from, resolve(dst, f));
}
console.log('onnxruntime-web runtime copied to src/renderer/public/ort');
