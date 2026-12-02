import { PROVIDERS, PROVIDER_IDS, isProviderId } from './providers';
import { CODING_LANGUAGES } from './types';
import type { AnswerFormat, AppSettings, ProviderConfig, ProviderId } from './types';

function defaultProviderConfigs(): Record<ProviderId, ProviderConfig> {
  const out = {} as Record<ProviderId, ProviderConfig>;
  for (const id of PROVIDER_IDS) {
    out[id] = { baseUrl: PROVIDERS[id].defaultBaseUrl, model: PROVIDERS[id].defaultModel };
  }
  return out;
}

export function defaultSettings(): AppSettings {
  return {
    ai: {
      mode: 'local',
      localProviderId: 'ollama',
      cloudProviderId: 'openai',
      temperature: 0.4,
      maxTokens: { short: 220, normal: 520, detailed: 1400 },
      providers: defaultProviderConfigs(),
    },
    answer: {
      format: 'normal',
      language: 'auto',
      autoAnswer: true,
      autoInterrupt: true,
      contextTurns: 4,
      useResume: true,
      defaultCodingLanguage: 'Python',
    },
    speech: {
      engine: 'local-whisper',
      whisperModel: 'base',
      language: 'auto',
      silenceMs: 900,
      cloudProviderId: 'openai',
      cloudModel: 'whisper-1',
      inputDeviceId: '',
    },
    privacy: {
      micConsentAccepted: false,
      storeHistory: true,
    },
  };
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const clamp = (n: unknown, lo: number, hi: number, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
const str = (v: unknown, fallback: string, max = 300) =>
  typeof v === 'string' ? v.trim().slice(0, max) : fallback;

function validBaseUrl(v: unknown, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  const s = v.trim().replace(/\/+$/, '');
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return fallback;
    return s;
  } catch {
    return fallback;
  }
}

/**
 * Merge an untrusted partial settings object onto a base settings object.
 * Every field is validated / clamped, so the result is always a valid AppSettings.
 */
export function mergeSettings(base: AppSettings, patch: unknown): AppSettings {
  if (!isObj(patch)) return base;
  const out: AppSettings = structuredClone(base);

  if (isObj(patch.ai)) {
    const a = patch.ai;
    out.ai.mode = oneOf(a.mode, ['local', 'cloud'] as const, out.ai.mode);
    if (isProviderId(a.localProviderId) && PROVIDERS[a.localProviderId].location === 'local')
      out.ai.localProviderId = a.localProviderId;
    if (isProviderId(a.cloudProviderId) && PROVIDERS[a.cloudProviderId].location === 'cloud')
      out.ai.cloudProviderId = a.cloudProviderId;
    out.ai.temperature = clamp(a.temperature, 0, 1.5, out.ai.temperature);
    if (isObj(a.maxTokens)) {
      for (const f of ['short', 'normal', 'detailed'] as AnswerFormat[]) {
        out.ai.maxTokens[f] = Math.round(clamp(a.maxTokens[f], 64, 8000, out.ai.maxTokens[f]));
      }
    }
    if (isObj(a.providers)) {
      for (const id of PROVIDER_IDS) {
        const p = a.providers[id];
        if (!isObj(p)) continue;
        out.ai.providers[id] = {
          baseUrl: validBaseUrl(p.baseUrl, out.ai.providers[id].baseUrl),
          model: str(p.model, out.ai.providers[id].model, 200) || out.ai.providers[id].model,
        };
      }
    }
  }

  if (isObj(patch.answer)) {
    const a = patch.answer;
    out.answer.format = oneOf(a.format, ['short', 'normal', 'detailed'] as const, out.answer.format);
    out.answer.language = oneOf(a.language, ['auto', 'en', 'hi'] as const, out.answer.language);
    out.answer.autoAnswer = bool(a.autoAnswer, out.answer.autoAnswer);
    out.answer.autoInterrupt = bool(a.autoInterrupt, out.answer.autoInterrupt);
    out.answer.contextTurns = Math.round(clamp(a.contextTurns, 0, 12, out.answer.contextTurns));
    out.answer.useResume = bool(a.useResume, out.answer.useResume);
    out.answer.defaultCodingLanguage = oneOf(a.defaultCodingLanguage, CODING_LANGUAGES, out.answer.defaultCodingLanguage);
  }

  if (isObj(patch.speech)) {
    const s = patch.speech;
    out.speech.engine = oneOf(s.engine, ['local-whisper', 'cloud-whisper'] as const, out.speech.engine);
    out.speech.whisperModel = oneOf(s.whisperModel, ['tiny', 'base', 'small'] as const, out.speech.whisperModel);
    out.speech.language = oneOf(s.language, ['auto', 'en', 'hi'] as const, out.speech.language);
    out.speech.silenceMs = Math.round(clamp(s.silenceMs, 400, 3000, out.speech.silenceMs));
    if (isProviderId(s.cloudProviderId) && PROVIDERS[s.cloudProviderId].supportsStt)
      out.speech.cloudProviderId = s.cloudProviderId;
    out.speech.cloudModel = str(s.cloudModel, out.speech.cloudModel, 100) || out.speech.cloudModel;
    out.speech.inputDeviceId = str(s.inputDeviceId, out.speech.inputDeviceId, 300);
  }

  if (isObj(patch.privacy)) {
    out.privacy.micConsentAccepted = bool(patch.privacy.micConsentAccepted, out.privacy.micConsentAccepted);
    out.privacy.storeHistory = bool(patch.privacy.storeHistory, out.privacy.storeHistory);
  }

  return out;
}

export function activeProviderId(s: AppSettings): ProviderId {
  return s.ai.mode === 'local' ? s.ai.localProviderId : s.ai.cloudProviderId;
}
