/// <reference lib="webworker" />
// Local Whisper (transformers.js + onnxruntime-web, WASM). Runs off the UI thread.
// The model is downloaded once from Hugging Face and cached by the browser Cache API.
import { env, pipeline } from '@huggingface/transformers';

export type WorkerIn =
  | { type: 'load'; size: 'tiny' | 'base' | 'small' }
  | { type: 'transcribe'; id: number; audio: Float32Array; language: 'en' | 'hi' | 'auto' };

export type WorkerOut =
  | { type: 'progress'; progress: number; file?: string }
  | { type: 'ready' }
  | { type: 'result'; id: number; text: string }
  | { type: 'error'; id?: number; message: string };

env.allowLocalModels = false;
env.useBrowserCache = true;
// Serve the WASM runtime from the app itself (copied by scripts/copy-ort.mjs) - no CDN.
const onnx = env.backends.onnx as unknown as { wasm: { wasmPaths: string; numThreads: number; proxy?: boolean } };
onnx.wasm.wasmPaths = `${self.location.origin}/ort/`;
onnx.wasm.numThreads = 1; // SharedArrayBuffer needs cross-origin isolation, which the app origin does not use
onnx.wasm.proxy = false;

type Asr = (audio: Float32Array, opts: Record<string, unknown>) => Promise<{ text: string } | { text: string }[]>;
let asr: Asr | null = null;
let loadedSize: string | null = null;
let loading: Promise<void> | null = null;

const post = (m: WorkerOut) => (self as unknown as Worker).postMessage(m);

function load(size: 'tiny' | 'base' | 'small'): Promise<void> {
  if (asr && loadedSize === size) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    const files = new Map<string, { loaded: number; total: number }>();
    const pipe = await pipeline('automatic-speech-recognition', `Xenova/whisper-${size}`, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status === 'progress' && p.file && p.total) {
          files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
          let l = 0;
          let t = 0;
          for (const f of files.values()) (l += f.loaded), (t += f.total);
          post({ type: 'progress', progress: t ? l / t : 0, file: p.file });
        }
      },
    });
    asr = pipe as unknown as Asr;
    loadedSize = size;
  })().finally(() => {
    loading = null;
  });
  return loading;
}

self.onmessage = async (ev: MessageEvent<WorkerIn>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'load') {
      await load(msg.size);
      post({ type: 'ready' });
    } else if (msg.type === 'transcribe') {
      if (!asr) throw new Error('Whisper model is not loaded yet.');
      const opts: Record<string, unknown> = { task: 'transcribe', chunk_length_s: 30, return_timestamps: false };
      if (msg.language === 'en') opts.language = 'english';
      if (msg.language === 'hi') opts.language = 'hindi';
      const out = await asr(msg.audio, opts);
      const text = Array.isArray(out) ? out.map((o) => o.text).join(' ') : out.text;
      post({ type: 'result', id: msg.id, text: text.trim() });
    }
  } catch (e) {
    post({ type: 'error', id: msg.type === 'transcribe' ? msg.id : undefined, message: e instanceof Error ? e.message : String(e) });
  }
};
