import { describe, expect, it } from 'vitest';
import { encodeWav, rms, Segmenter, SAMPLE_RATE } from '../../src/shared/audio';
import { isWav } from '../../src/server/speech/stt';

const tone = (ms: number, amp = 0.2, hz = 220): Float32Array => {
  const n = Math.round((SAMPLE_RATE * ms) / 1000);
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE) * amp * (0.6 + 0.4 * Math.sin(i / 700));
  return a;
};
const noise = (ms: number, amp = 0.002): Float32Array => {
  const n = Math.round((SAMPLE_RATE * ms) / 1000);
  const a = new Float32Array(n);
  let seed = 1;
  for (let i = 0; i < n; i++) {
    seed = (seed * 16807) % 2147483647;
    a[i] = ((seed / 2147483647) * 2 - 1) * amp;
  }
  return a;
};
const cat = (...parts: Float32Array[]) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
};
const feed = (seg: Segmenter, audio: Float32Array, chunk = 512) => {
  const out: Float32Array[] = [];
  for (let i = 0; i < audio.length; i += chunk) out.push(...seg.push(audio.subarray(i, i + chunk)));
  return out;
};
const ms = (a: Float32Array) => (a.length / SAMPLE_RATE) * 1000;

describe('Segmenter', () => {
  it('cuts one utterance after the configured silence', () => {
    const s = new Segmenter({ silenceMs: 800 });
    const out = feed(s, cat(noise(500), tone(1500), noise(1500)));
    expect(out).toHaveLength(1);
    expect(ms(out[0])).toBeGreaterThan(1500);
    expect(ms(out[0])).toBeLessThan(2300); // pre-roll + speech + short tail, not the whole 1.5 s silence
    expect(rms(out[0])).toBeGreaterThan(0.05);
  });
  it('splits two questions separated by a pause', () => {
    const s = new Segmenter({ silenceMs: 700 });
    const out = feed(s, cat(noise(300), tone(1200), noise(1000), tone(900), noise(1000)));
    expect(out).toHaveLength(2);
  });
  it('keeps a short mid-sentence pause inside one utterance', () => {
    const s = new Segmenter({ silenceMs: 900 });
    const out = feed(s, cat(noise(300), tone(800), noise(400), tone(800), noise(1500)));
    expect(out).toHaveLength(1);
    expect(ms(out[0])).toBeGreaterThan(2000);
  });
  it('ignores background noise and very short clicks', () => {
    const s = new Segmenter({ silenceMs: 600 });
    expect(feed(s, cat(noise(2000, 0.005), tone(100), noise(1500)))).toHaveLength(0);
    expect(s.speaking).toBe(false);
  });
  it('splits endless speech at the max segment length', () => {
    const s = new Segmenter({ silenceMs: 800, maxSegmentMs: 3000 });
    const out = feed(s, cat(noise(200), tone(7500), noise(1200)));
    expect(out.length).toBeGreaterThanOrEqual(2);
    for (const seg of out) expect(ms(seg)).toBeLessThanOrEqual(3100);
  });
  it('flush() returns speech still in progress', () => {
    const s = new Segmenter({ silenceMs: 900 });
    feed(s, cat(noise(300), tone(1200)));
    expect(s.speaking).toBe(true);
    const seg = s.flush();
    expect(seg).not.toBeNull();
    expect(s.speaking).toBe(false);
    expect(s.flush()).toBeNull();
  });
  it('adapts to a noisy room', () => {
    const s = new Segmenter({ silenceMs: 700 });
    const out = feed(s, cat(noise(1500, 0.02), tone(1200, 0.35), noise(1200, 0.02)));
    expect(out).toHaveLength(1);
  });
  it('works with arbitrary chunk sizes', () => {
    const audio = cat(noise(300), tone(1000), noise(1200));
    for (const size of [1, 100, 333, 4096]) {
      expect(feed(new Segmenter({ silenceMs: 700 }), audio, size), `chunk ${size}`).toHaveLength(1);
    }
  });
});

describe('encodeWav', () => {
  it('produces a valid 16 kHz mono PCM16 WAV accepted by the backend', () => {
    const wav = encodeWav(Float32Array.from([0, 0.5, -0.5, 1, -1, 2, -2]));
    const v = new DataView(wav.buffer);
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe('RIFF');
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(40, true)).toBe(14);
    expect(v.getInt16(46, true)).toBe(Math.trunc(0.5 * 0x7fff)); // 0.5
    expect(v.getInt16(48, true)).toBe(-0x4000); // -0.5
    expect(v.getInt16(50, true)).toBe(0x7fff); // 1.0 clipped
    expect(v.getInt16(52, true)).toBe(-0x8000);
    expect(v.getInt16(54, true)).toBe(0x7fff); // 2.0 clamped
    expect(isWav(Buffer.concat([Buffer.from(wav), Buffer.alloc(60)]))).toBe(true);
  });
});
