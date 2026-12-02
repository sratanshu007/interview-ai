import { PROVIDERS } from '../../shared/providers';
import type { SttResult } from '../../shared/types';
import type { Store } from '../db/store';
import { joinUrl, providerFetch } from '../ai/providers/http';
import { ProviderError } from '../ai/providers/types';
import { log } from '../logger';

const MAX_AUDIO_BYTES = 12 * 1024 * 1024;

/** Strict RIFF/WAVE check so that arbitrary bytes are never forwarded to a provider. */
export function isWav(buf: Buffer): boolean {
  return buf.length > 44 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE';
}

/**
 * Cloud / self-hosted Whisper through any OpenAI-compatible `/audio/transcriptions` endpoint
 * (OpenAI, Groq, faster-whisper-server, whisper.cpp server, LocalAI, ...).
 * The microphone audio is only uploaded while the user has the cloud engine selected.
 */
export async function transcribeCloud(
  store: Store,
  wav: Buffer,
  opts: { language?: 'en' | 'hi' | 'auto'; signal?: AbortSignal } = {},
): Promise<SttResult> {
  if (!isWav(wav)) throw new ProviderError('Audio must be a WAV file (16 kHz mono PCM).', 400, 'bad_request');
  if (wav.length > MAX_AUDIO_BYTES) throw new ProviderError('Audio segment is too large.', 413, 'bad_request');

  const settings = store.getSettings();
  const id = settings.speech.cloudProviderId;
  const info = PROVIDERS[id];
  if (!info.supportsStt) throw new ProviderError(`${info.label} does not provide speech-to-text.`, 400, 'bad_request');
  const apiKey = store.getCredential(id);
  if (info.requiresKey && !apiKey) {
    throw new ProviderError(`No API key saved for ${info.label}. Add it in Models, or switch to the local Whisper engine.`, undefined, 'auth');
  }

  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav');
  form.append('model', settings.speech.cloudModel);
  form.append('response_format', 'json');
  form.append('temperature', '0');
  const lang = opts.language ?? settings.speech.language;
  if (lang === 'en' || lang === 'hi') form.append('language', lang);
  form.append('prompt', 'Technical job interview question about software engineering, programming, databases, cloud and system design.');

  const base = settings.ai.providers[id].baseUrl;
  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const t0 = Date.now();
  const res = await providerFetch(
    joinUrl(base, '/audio/transcriptions'),
    { method: 'POST', headers, body: form },
    { label: info.label, signal: opts.signal, firstByteTimeoutMs: 60_000 },
  );
  const json = (await res.json()) as { text?: string; language?: string };
  log.info(`stt ok provider=${id} bytes=${wav.length} ${Date.now() - t0}ms`);
  return { text: (json.text ?? '').trim(), language: json.language };
}
