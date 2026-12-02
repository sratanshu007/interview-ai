// Shared domain types used by the renderer, the embedded backend and the Electron main process.

export type Lang = 'en' | 'hi';
export type Script = 'latin' | 'devanagari';
export type AnswerFormat = 'short' | 'normal' | 'detailed';

export type Category =
  | 'hr'
  | 'technical'
  | 'coding'
  | 'system_design'
  | 'database'
  | 'behavioral'
  | 'management'
  | 'product'
  | 'software_engineering'
  | 'devops_cloud'
  | 'general';

export const CATEGORY_LABELS: Record<Category, string> = {
  hr: 'HR',
  technical: 'Technical',
  coding: 'Coding',
  system_design: 'System Design',
  database: 'Database',
  behavioral: 'Behavioral',
  management: 'Management',
  product: 'Product Management',
  software_engineering: 'Software Engineering',
  devops_cloud: 'DevOps & Cloud',
  general: 'General',
};

export const ALL_CATEGORIES = Object.keys(CATEGORY_LABELS) as Category[];

export const CODING_LANGUAGES = [
  'JavaScript',
  'TypeScript',
  'Python',
  'Java',
  'C++',
  'SQL',
  'React',
  'Node.js',
  'React Native',
] as const;
export type CodingLanguage = (typeof CODING_LANGUAGES)[number];

// ---------------------------------------------------------------------------
// AI providers
// ---------------------------------------------------------------------------

export type ProviderId =
  | 'ollama'
  | 'lmstudio'
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'openrouter'
  | 'groq'
  | 'custom';

/** Wire protocol a provider speaks. */
export type ProviderProtocol = 'ollama' | 'openai' | 'anthropic' | 'gemini';

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  location: 'local' | 'cloud';
  protocol: ProviderProtocol;
  defaultBaseUrl: string;
  defaultModel: string;
  requiresKey: boolean;
  /** Whether the provider can also do speech-to-text through /audio/transcriptions. */
  supportsStt: boolean;
}

export interface ProviderConfig {
  baseUrl: string;
  model: string;
}

/** Provider info returned to the UI. Never contains the key itself. */
export interface ProviderStatus extends ProviderInfo {
  hasKey: boolean;
  keyHint: string | null; // e.g. "••••abcd"
  config: ProviderConfig;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export type AnswerLanguage = 'auto' | 'en' | 'hi';
export type SpeechEngine = 'local-whisper' | 'cloud-whisper';
export type WhisperModelSize = 'tiny' | 'base' | 'small';

export interface AppSettings {
  ai: {
    mode: 'local' | 'cloud';
    localProviderId: ProviderId;
    cloudProviderId: ProviderId;
    temperature: number; // 0 - 1.5
    /** Max output tokens per answer format (response-length settings). */
    maxTokens: Record<AnswerFormat, number>;
    providers: Record<ProviderId, ProviderConfig>;
  };
  answer: {
    format: AnswerFormat;
    language: AnswerLanguage;
    autoAnswer: boolean; // answer detected questions automatically
    autoInterrupt: boolean; // cancel the running answer when a new question arrives
    contextTurns: number; // previous Q/A turns sent to the model
    useResume: boolean;
    /** Used when a spoken coding question does not name a language. */
    defaultCodingLanguage: CodingLanguage;
  };
  speech: {
    engine: SpeechEngine;
    whisperModel: WhisperModelSize;
    language: AnswerLanguage; // spoken language hint for Whisper
    silenceMs: number; // end-of-utterance silence
    cloudProviderId: ProviderId; // provider used for cloud Whisper
    cloudModel: string;
    inputDeviceId: string; // '' = system default
  };
  privacy: {
    micConsentAccepted: boolean;
    storeHistory: boolean;
  };
}

// ---------------------------------------------------------------------------
// Resume
// ---------------------------------------------------------------------------

export interface ExperienceItem {
  heading: string;
  period?: string;
  details: string[];
}
export interface ProjectItem {
  name: string;
  details: string[];
  technologies: string[];
}
export interface EducationItem {
  heading: string;
  period?: string;
  details: string[];
}

export interface ResumeProfile {
  name?: string;
  email?: string;
  skills: string[];
  experience: ExperienceItem[];
  projects: ProjectItem[];
  education: EducationItem[];
  technologies: string[];
  achievements: string[];
}

export interface ResumeRecord {
  id: number;
  fileName: string;
  active: boolean;
  createdAt: string;
  profile: ResumeProfile;
  charCount: number;
}

// ---------------------------------------------------------------------------
// Sessions & history
// ---------------------------------------------------------------------------

export interface SessionRecord {
  id: number;
  title: string;
  mode: 'live' | 'mock' | 'coding';
  startedAt: string;
  endedAt: string | null;
  turnCount: number;
}

export interface TurnRecord {
  id: number;
  sessionId: number;
  question: string;
  category: Category;
  language: Lang;
  format: AnswerFormat;
  answer: string;
  model: string;
  latencyMs: number;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Misc API payloads
// ---------------------------------------------------------------------------

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  latencyMs?: number;
  models?: string[];
}

export interface SttResult {
  text: string;
  language?: string;
}

export interface HealthInfo {
  ok: true;
  version: string;
  dbPath: string;
  encryption: 'os-keychain' | 'file-key';
}
