import { encodeWav } from '../../shared/audio';
import type { AppSettings } from '../../shared/types';
import type { Api } from '../core/api';
import type { WorkerIn, WorkerOut } from './whisper.worker';

export type SpeechLang = 'en' | 'hi' | 'auto';

export interface Transcriber {
  /** Loads models / validates credentials. `onProgress` receives 0..1 while downloading. */
  prepare(onProgress: (p: number) => void): Promise<void>;
  transcribe(audio: Float32Array, lang: SpeechLang): Promise<string>;
  dispose(): void;
}

/** Whisper running in a Web Worker inside the app. Audio never leaves the device. */
export class LocalWhisper implements Transcriber {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve(t: string): void; reject(e: Error): void }>();
  private ready: { resolve(): void; reject(e: Error): void; onProgress(p: number): void } | null = null;
  private isReady = false;

  constructor(private readonly size: AppSettings['speech']['whisperModel']) {}

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./whisper.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<WorkerOut>) => {
      const m = ev.data;
      if (m.type === 'progress') this.ready?.onProgress(m.progress);
      else if (m.type === 'ready') {
        this.isReady = true;
        this.ready?.resolve();
        this.ready = null;
      } else if (m.type === 'result') {
        this.pending.get(m.id)?.resolve(m.text);
        this.pending.delete(m.id);
      } else if (m.type === 'error') {
        const err = new Error(m.message);
        if (m.id !== undefined) {
          this.pending.get(m.id)?.reject(err);
          this.pending.delete(m.id);
        } else {
          this.ready?.reject(err);
          this.ready = null;
        }
      }
    };
    w.onerror = (e) => {
      const err = new Error(e.message || 'Whisper worker crashed');
      this.ready?.reject(err);
      this.ready = null;
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
    this.worker = w;
    return w;
  }

  prepare(onProgress: (p: number) => void): Promise<void> {
    if (this.isReady) return Promise.resolve();
    const w = this.ensureWorker();
    return new Promise<void>((resolve, reject) => {
      this.ready = { resolve, reject, onProgress };
      w.postMessage({ type: 'load', size: this.size } satisfies WorkerIn);
    }).catch((e: Error) => {
      const net = /fetch|network|load failed/i.test(e.message);
      throw new Error(
        net
          ? `Could not download the Whisper "${this.size}" model (needs internet once). Connect, or switch Speech engine to Cloud/self-hosted Whisper in Settings. (${e.message})`
          : `Whisper failed to load: ${e.message}`,
      );
    });
  }

  transcribe(audio: Float32Array, lang: SpeechLang): Promise<string> {
    const w = this.ensureWorker();
    const id = this.nextId++;
    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      w.postMessage({ type: 'transcribe', id, audio, language: lang } satisfies WorkerIn, [audio.buffer]);
    });
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.isReady = false;
    for (const p of this.pending.values()) p.reject(new Error('Stopped'));
    this.pending.clear();
  }
}

/** Whisper through an OpenAI-compatible endpoint (OpenAI, Groq, self-hosted faster-whisper, ...). */
export class CloudWhisper implements Transcriber {
  constructor(
    private readonly api: Api,
    private readonly hasKeyOrLocal: () => boolean,
    private readonly providerLabel: string,
  ) {}

  async prepare(): Promise<void> {
    if (!this.hasKeyOrLocal()) throw new Error(`Add an API key for ${this.providerLabel} in Models, or switch the speech engine to local Whisper.`);
  }

  async transcribe(audio: Float32Array, lang: SpeechLang): Promise<string> {
    const r = await this.api.stt(encodeWav(audio), lang);
    return r.text;
  }

  dispose(): void {
    /* nothing to release */
  }
}
