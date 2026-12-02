// Pure audio helpers (no DOM / Node APIs) so they can be unit-tested and used by the renderer.

export const SAMPLE_RATE = 16000;

export function rms(frame: Float32Array): number {
  if (frame.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i];
  return Math.sqrt(s / frame.length);
}

/** Encodes mono Float32 samples (-1..1) as a 16-bit PCM WAV file. */
export function encodeWav(samples: Float32Array, sampleRate = SAMPLE_RATE): Uint8Array {
  const dataLen = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataLen);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataLen, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, dataLen, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

export interface SegmenterOptions {
  /** Silence that ends an utterance. */
  silenceMs: number;
  sampleRate?: number;
  /** Utterances shorter than this are discarded as clicks/noise. */
  minSpeechMs?: number;
  /** Long monologues are split here so transcription latency stays bounded. */
  maxSegmentMs?: number;
  /** Audio kept from before speech was detected so the first word is not clipped. */
  preRollMs?: number;
  /** Absolute RMS floor for speech. */
  minRms?: number;
  /** Speech must exceed noiseFloor * startFactor. */
  startFactor?: number;
}

const FRAME_MS = 20;

/**
 * Energy-based voice activity detector that cuts a continuous 16 kHz mono stream into utterances.
 * Adaptive noise floor, pre-roll, hang-over and max-length splitting.
 */
export class Segmenter {
  private readonly sr: number;
  private readonly frameLen: number;
  private readonly silenceFrames: number;
  private readonly minSpeechFrames: number;
  private readonly maxFrames: number;
  private readonly preRollFrames: number;
  private readonly minRms: number;
  private readonly startFactor: number;

  private carry = new Float32Array(0);
  private preRoll: Float32Array[] = [];
  private current: Float32Array[] = [];
  private voicedRun = 0;
  private silenceRun = 0;
  private voicedFrames = 0;
  private noiseFloor = 0.004;
  private _speaking = false;
  private _level = 0;

  constructor(opts: SegmenterOptions) {
    this.sr = opts.sampleRate ?? SAMPLE_RATE;
    this.frameLen = Math.round((this.sr * FRAME_MS) / 1000);
    this.silenceFrames = Math.max(1, Math.round(opts.silenceMs / FRAME_MS));
    this.minSpeechFrames = Math.max(1, Math.round((opts.minSpeechMs ?? 400) / FRAME_MS));
    this.maxFrames = Math.round((opts.maxSegmentMs ?? 20000) / FRAME_MS);
    this.preRollFrames = Math.round((opts.preRollMs ?? 300) / FRAME_MS);
    this.minRms = opts.minRms ?? 0.012;
    this.startFactor = opts.startFactor ?? 3;
  }

  get speaking(): boolean {
    return this._speaking;
  }
  /** RMS of the most recent frame (for a level meter). */
  get level(): number {
    return this._level;
  }

  /** Feed audio; returns zero or more finished utterances. */
  push(chunk: Float32Array): Float32Array[] {
    const out: Float32Array[] = [];
    let data = chunk;
    if (this.carry.length) {
      data = new Float32Array(this.carry.length + chunk.length);
      data.set(this.carry);
      data.set(chunk, this.carry.length);
    }
    let i = 0;
    for (; i + this.frameLen <= data.length; i += this.frameLen) {
      const seg = this.frame(data.slice(i, i + this.frameLen));
      if (seg) out.push(seg);
    }
    this.carry = data.slice(i);
    return out;
  }

  /** Emits whatever speech is buffered (call when listening stops). */
  flush(): Float32Array | null {
    const seg = this._speaking && this.voicedFrames >= this.minSpeechFrames ? this.concat(this.current) : null;
    this.reset();
    return seg;
  }

  reset(): void {
    this.carry = new Float32Array(0);
    this.preRoll = [];
    this.current = [];
    this.voicedRun = 0;
    this.silenceRun = 0;
    this.voicedFrames = 0;
    this._speaking = false;
  }

  private frame(f: Float32Array): Float32Array | null {
    const e = rms(f);
    this._level = e;
    const threshold = Math.max(this.minRms, this.noiseFloor * this.startFactor);
    const voiced = e >= threshold;

    if (!this._speaking) {
      // Track ambient noise only while nobody speaks.
      this.noiseFloor = Math.min(0.05, Math.max(0.001, this.noiseFloor * 0.95 + e * 0.05));
      this.preRoll.push(f);
      if (this.preRoll.length > this.preRollFrames + 3) this.preRoll.shift();
      this.voicedRun = voiced ? this.voicedRun + 1 : 0;
      if (this.voicedRun >= 3) {
        this._speaking = true;
        this.current = [...this.preRoll];
        this.preRoll = [];
        this.voicedFrames = this.voicedRun;
        this.silenceRun = 0;
      }
      return null;
    }

    this.current.push(f);
    if (voiced) {
      this.voicedFrames++;
      this.silenceRun = 0;
    } else {
      this.silenceRun++;
    }

    if (this.silenceRun >= this.silenceFrames) {
      const keepSilence = 8; // ~160 ms of trailing silence is plenty for Whisper
      const trimmed = this.current.slice(0, Math.max(1, this.current.length - this.silenceRun + keepSilence));
      const seg = this.voicedFrames >= this.minSpeechFrames ? this.concat(trimmed) : null;
      this.endUtterance();
      return seg;
    }
    if (this.current.length >= this.maxFrames) {
      const seg = this.concat(this.current);
      this.current = [];
      this.voicedFrames = 0;
      this.silenceRun = 0;
      return seg;
    }
    return null;
  }

  private endUtterance(): void {
    this.current = [];
    this._speaking = false;
    this.voicedRun = 0;
    this.silenceRun = 0;
    this.voicedFrames = 0;
  }

  private concat(frames: Float32Array[]): Float32Array {
    let n = 0;
    for (const f of frames) n += f.length;
    const out = new Float32Array(n);
    let o = 0;
    for (const f of frames) {
      out.set(f, o);
      o += f.length;
    }
    return out;
  }
}
