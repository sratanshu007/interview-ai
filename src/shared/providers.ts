import type { ProviderId, ProviderInfo } from './types';

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  ollama: {
    id: 'ollama',
    label: 'Ollama (local)',
    location: 'local',
    protocol: 'ollama',
    defaultBaseUrl: 'http://127.0.0.1:11434',
    defaultModel: 'llama3.1:8b',
    requiresKey: false,
    supportsStt: false,
  },
  lmstudio: {
    id: 'lmstudio',
    label: 'LM Studio / llama.cpp (local, OpenAI-compatible)',
    location: 'local',
    protocol: 'openai',
    defaultBaseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: 'local-model',
    requiresKey: false,
    supportsStt: true,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    location: 'cloud',
    protocol: 'openai',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    supportsStt: true,
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    location: 'cloud',
    protocol: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-5',
    requiresKey: true,
    supportsStt: false,
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    location: 'cloud',
    protocol: 'gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-2.0-flash',
    requiresKey: true,
    supportsStt: false,
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    location: 'cloud',
    protocol: 'openai',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    requiresKey: true,
    supportsStt: false,
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    location: 'cloud',
    protocol: 'openai',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresKey: true,
    supportsStt: true,
  },
  custom: {
    id: 'custom',
    label: 'Custom OpenAI-compatible endpoint',
    location: 'cloud',
    protocol: 'openai',
    defaultBaseUrl: 'https://example.com/v1',
    defaultModel: 'model-name',
    requiresKey: true,
    supportsStt: true,
  },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];
export const LOCAL_PROVIDER_IDS = PROVIDER_IDS.filter((p) => PROVIDERS[p].location === 'local');
export const CLOUD_PROVIDER_IDS = PROVIDER_IDS.filter((p) => PROVIDERS[p].location === 'cloud');

export function isProviderId(v: unknown): v is ProviderId {
  return typeof v === 'string' && v in PROVIDERS;
}

/** Default speech-to-text model per provider for the cloud Whisper engine. */
export const DEFAULT_STT_MODELS: Partial<Record<ProviderId, string>> = {
  openai: 'whisper-1',
  groq: 'whisper-large-v3-turbo',
  lmstudio: 'whisper-1',
  custom: 'whisper-1',
};
