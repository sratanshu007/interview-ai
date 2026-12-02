import { detectLanguage } from './language';
import type { Lang } from './types';

export interface DetectedQuestion {
  text: string;
  language: Lang;
}

export interface QuestionAnalysis {
  isQuestion: boolean;
  /** True when the utterance looks finished (ends cleanly, not mid-sentence). */
  complete: boolean;
}

// Whisper regularly hallucinates these on near-silence.
const HALLUCINATIONS = new Set([
  'you', 'thank you', 'thanks', 'thank you.', 'thanks for watching', 'thank you for watching', 'bye', 'bye.',
  'okay', 'ok', 'um', 'uh', 'hmm', 'mm', 'yeah', 'yes', 'no', 'so', 'subtitles by the amara.org community',
]);

const EN_STARTERS = [
  'what', "what's", 'whats', 'why', 'how', "how's", 'when', 'where', 'who', 'whom', 'whose', 'which',
  'can', 'could', 'would', 'will', 'should', 'shall', 'do', 'does', 'did', 'is', 'are', 'was', 'were',
  'have', 'has', 'had', 'may', 'might', 'must',
];
const EN_PHRASES = [
  'tell me', 'tell us', 'explain', 'describe', 'walk me through', 'walk us through', 'give me', 'give an example',
  'talk about', 'talk me through', 'share', 'compare', 'differentiate', 'distinguish', 'define', 'write', 'implement',
  'design', 'develop', 'create', 'build', 'solve', 'let us', "let's talk", 'i would like to know', "i'd like to know",
  'introduce yourself', 'elaborate', 'discuss', 'list', 'name', 'suppose', 'imagine', 'consider', 'what is', 'how do',
];
const HINGLISH_Q_WORDS = [
  'kya', 'kaise', 'kaisa', 'kaisi', 'kyun', 'kyon', 'kyu', 'kab', 'kahan', 'kaun', 'kitna', 'kitne', 'kaunsa', 'konsa',
  'batao', 'bataiye', 'batayiye', 'bataiyega', 'btao', 'samjhao', 'samjhaiye', 'samjhaiyega', 'sunao', 'sunaiye', 'explain karo', 'explain kijiye',
];
const DEVANAGARI_Q_WORDS = [
  'क्या', 'कैसे', 'क्यों', 'कब', 'कहाँ', 'कहां', 'कौन', 'कितना', 'कितने', 'कौनसा', 'कौन सा', 'बताइए', 'बताइये', 'बताओ',
  'बताएं', 'बताएँ', 'समझाइए', 'समझाइये', 'समझाओ', 'समझाएं', 'सुनाइए', 'बताइयेगा', 'समझाइयेगा', 'के बारे में',
];

// A sentence ending with one of these words is clearly cut off mid-thought.
const DANGLING_END = new Set([
  'and', 'or', 'but', 'the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'about', 'between', 'from', 'by',
  'as', 'if', 'that', 'which', 'is', 'are', 'was', 'were', 'your', 'my', 'our', 'their', 'its', 'when', 'while', 'so',
  'aur', 'ya', 'ka', 'ki', 'ke', 'mein', 'se', 'ko', 'par', 'liye',
  'और', 'या', 'का', 'की', 'के', 'में', 'से', 'को', 'पर', 'लिए',
]);

const FILLER_PREFIX = /^(?:(?:okay|ok|alright|all right|right|so|well|now|um+|uh+|hmm+|great|good|nice|cool|perfect|thanks|thank you)[\s,.!-]+)+/i;

function words(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

export function splitSentences(text: string): string[] {
  const parts = text.match(/[^.?!।]+[.?!।]*/g) ?? [text];
  return parts.map((p) => p.trim()).filter(Boolean);
}

function startsWithAny(lower: string, list: string[]): boolean {
  return list.some((s) => lower === s || lower.startsWith(s + ' ') || lower.startsWith(s + ','));
}

function containsToken(lower: string, list: string[]): boolean {
  return list.some((s) => {
    if (/[^\u0000-\u007f]/.test(s)) return lower.includes(s);
    return new RegExp(`(?:^|[^a-z])${s}(?:[^a-z]|$)`, 'i').test(lower);
  });
}

function sentenceIsQuestion(sentence: string): boolean {
  const s = sentence.trim().replace(FILLER_PREFIX, '');
  if (!s) return false;
  if (s.endsWith('?')) return true;
  const lower = s.toLowerCase();
  if (startsWithAny(lower, EN_STARTERS) && words(s).length >= 3) return true;
  if (EN_PHRASES.some((p) => lower.startsWith(p + ' ') || lower === p)) return true;
  if (/(?:^|[\s,])(?:can|could|would) you (?:please )?(?:tell|explain|describe|walk|give|share|write|implement)/.test(lower)) return true;
  if (/\b(?:tell me about|explain to me|what do you (?:think|know)|how would you|how do you|difference between)\b/.test(lower)) return true;
  if (containsToken(lower, HINGLISH_Q_WORDS)) return true;
  if (containsToken(s, DEVANAGARI_Q_WORDS)) return true;
  return false;
}

/** Cleans a transcript: collapses whitespace, strips leading filler. */
export function cleanTranscript(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\[[^\]]*\]/g, '').trim();
}

export function isHallucination(text: string): boolean {
  const t = cleanTranscript(text).toLowerCase().replace(/[.!?,]+$/g, '');
  if (!t) return true;
  if (t.length < 3) return true;
  return HALLUCINATIONS.has(t);
}

export function analyzeUtterance(text: string): QuestionAnalysis {
  const t = cleanTranscript(text);
  if (!t) return { isQuestion: false, complete: false };
  const sentences = splitSentences(t);
  const isQuestion = sentences.some(sentenceIsQuestion);
  const last = sentences[sentences.length - 1] ?? t;
  const endsClean = /[?.!।]$/.test(last);
  const lastWord = (words(last).pop() ?? '').toLowerCase().replace(/[^\p{L}]/gu, '');
  const dangling = DANGLING_END.has(lastWord);
  const complete = endsClean ? !dangling || last.endsWith('?') : words(t).length >= 4 && !dangling;
  return { isQuestion, complete };
}

/** Strip greeting/filler from the start and bound the length so prompts stay small. */
export function normalizeQuestionText(text: string, maxChars = 700): string {
  let t = cleanTranscript(text).replace(FILLER_PREFIX, '').trim();
  if (t.length > maxChars) t = t.slice(t.length - maxChars);
  return t;
}

export function normalizeForCache(text: string): string {
  return cleanTranscript(text).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
}

export interface AccumulatorOptions {
  /** Segments closer together than this are treated as one spoken thought. */
  mergeWindowMs?: number;
  /** How long to wait for the rest of a question that looks cut off. */
  incompleteWaitMs?: number;
}

/**
 * Turns a stream of transcribed speech segments into complete questions.
 *
 *  - merges consecutive segments (the speaker paused mid-question),
 *  - emits as soon as a question looks finished,
 *  - emits a cut-off question after `incompleteWaitMs`,
 *  - drops non-question chatter and Whisper hallucinations.
 */
export class QuestionAccumulator {
  private pending = '';
  private lastAt = 0;
  private readonly mergeWindowMs: number;
  private readonly incompleteWaitMs: number;

  constructor(opts: AccumulatorOptions = {}) {
    this.mergeWindowMs = opts.mergeWindowMs ?? 5000;
    this.incompleteWaitMs = opts.incompleteWaitMs ?? 2500;
  }

  push(segment: string, nowMs: number): DetectedQuestion | null {
    const seg = cleanTranscript(segment);
    if (isHallucination(seg)) return null;
    if (this.pending && nowMs - this.lastAt > this.mergeWindowMs) this.pending = '';
    this.pending = this.pending ? `${this.pending} ${seg}` : seg;
    this.lastAt = nowMs;
    const a = analyzeUtterance(this.pending);
    if (a.isQuestion && a.complete) return this.emit();
    return null;
  }

  /** Call periodically (e.g. every 500 ms). */
  tick(nowMs: number): DetectedQuestion | null {
    if (!this.pending) return null;
    if (nowMs - this.lastAt < this.incompleteWaitMs) return null;
    const a = analyzeUtterance(this.pending);
    if (a.isQuestion && words(this.pending).length >= 3) return this.emit();
    // Non-question statement that nobody followed up on: discard.
    this.pending = '';
    return null;
  }

  hasPending(): boolean {
    return this.pending.length > 0;
  }

  reset(): void {
    this.pending = '';
    this.lastAt = 0;
  }

  private emit(): DetectedQuestion {
    const text = normalizeQuestionText(this.pending);
    this.pending = '';
    return { text, language: detectLanguage(text).lang };
  }
}
