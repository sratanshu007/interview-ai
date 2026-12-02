import { createHash } from 'node:crypto';
import { classifyQuestion } from '../../shared/classifier';
import { detectLanguage } from '../../shared/language';
import { normalizeForCache, normalizeQuestionText } from '../../shared/question';
import { spokenText } from '../../shared/answerSections';
import {
  buildCodingSystemPrompt,
  buildMessages,
  buildSystemPrompt,
  formatResumeForPrompt,
  maxTokensFor,
} from '../../shared/prompts';
import type { HistoryTurn } from '../../shared/prompts';
import type { AskMessage, ServerEvent } from '../../shared/protocol';
import { CODING_LANGUAGES } from '../../shared/types';
import type { AnswerFormat, Category, CodingLanguage, Lang, Script } from '../../shared/types';
import type { Store } from '../db/store';
import { log } from '../logger';
import { isAbort } from './providers/http';
import { ProviderError } from './providers/types';
import type { ModelManager } from './modelManager';

interface CacheEntry {
  text: string;
  category: Category;
  language: Lang;
}

const MAX_QUESTION_CHARS = 4000;
const CACHE_SIZE = 60;
const CODING_HINTS: [RegExp, CodingLanguage][] = [
  [/\btype ?script\b/i, 'TypeScript'],
  [/\breact native\b/i, 'React Native'],
  [/\bnode(?:\.?js)?\b/i, 'Node.js'],
  [/\breact(?:\.?js)?\b/i, 'React'],
  [/\bjava ?script\b|\bjs\b/i, 'JavaScript'],
  [/\bpython\b/i, 'Python'],
  [/\bjava\b/i, 'Java'],
  [/\bc\+\+|\bcpp\b/i, 'C++'],
  [/\bsql\b|\bquery\b/i, 'SQL'],
];

export function inferCodingLanguage(text: string, fallback: CodingLanguage): CodingLanguage {
  for (const [re, lang] of CODING_HINTS) if (re.test(text)) return lang;
  return fallback;
}

export class AnswerEngine {
  private readonly cache = new Map<string, CacheEntry>();
  /** In-memory conversation context per session (also works when history storage is disabled). */
  private readonly contexts = new Map<number, HistoryTurn[]>();
  private resumeCache: { id: number; text: string } | null = null;

  constructor(
    private readonly store: Store,
    private readonly models: ModelManager,
  ) {}

  /**
   * Runs one question end-to-end, streaming events through `emit`.
   * Resolves when finished; never throws (errors are emitted as `answer.error`).
   */
  async run(msg: AskMessage, emit: (e: ServerEvent) => void, signal: AbortSignal): Promise<void> {
    const t0 = Date.now();
    try {
      const settings = this.store.getSettings();
      const coding = msg.kind === 'coding';
      const question = normalizeQuestionText(msg.question, MAX_QUESTION_CHARS);
      if (!question) throw new ProviderError('The question is empty.', undefined, 'bad_request');

      // --- language, category, format
      const detected = detectLanguage(question);
      const forced = settings.answer.language;
      const language: Lang = forced === 'auto' ? detected.lang : forced;
      // Hindi answers follow the script the interviewer used; forced-Hindi on an English question uses Devanagari.
      let script: Script = 'latin';
      if (language === 'hi') script = detected.lang === 'hi' ? detected.script : 'devanagari';
      const classified = msg.category ? { category: msg.category } : classifyQuestion(question);
      let category: Category = coding ? 'coding' : classified.category;
      const format: AnswerFormat = msg.format ?? settings.answer.format;

      // Interview questions that are coding problems use the structured coding answer.
      const useCodingPrompt = coding || category === 'coding';
      if (useCodingPrompt) category = 'coding';
      const codingLanguage: CodingLanguage =
        msg.codingLanguage && CODING_LANGUAGES.includes(msg.codingLanguage)
          ? msg.codingLanguage
          : inferCodingLanguage(question, settings.answer.defaultCodingLanguage);

      // --- provider
      const resolved = this.models.resolve();
      const modelName = resolved.config.model;

      // --- session
      let sessionId = msg.sessionId;
      if (!sessionId || !this.store.getSession(sessionId)) {
        const title = (coding ? 'Coding · ' : 'Interview · ') + new Date().toLocaleString();
        sessionId = this.store.createSession(title, coding ? 'coding' : 'live').id;
      }

      emit({
        type: 'answer.start',
        id: msg.id,
        question,
        category,
        language,
        format: useCodingPrompt ? 'detailed' : format,
        model: modelName,
        provider: resolved.info.label,
        sessionId,
      });

      // --- resume
      let resumeText = '';
      let resumeId = 0;
      if (settings.answer.useResume && !useCodingPrompt) {
        const r = this.store.getActiveResume();
        if (r) {
          resumeId = r.id;
          if (this.resumeCache?.id !== r.id) this.resumeCache = { id: r.id, text: formatResumeForPrompt(r.profile) };
          resumeText = this.resumeCache.text;
        }
      }

      // --- history context
      const history = this.history(sessionId, settings.answer.contextTurns);

      // --- cache (identical question, same settings and same conversation state)
      const cacheKey = createHash('sha256')
        .update(
          JSON.stringify([
            normalizeForCache(question),
            useCodingPrompt ? 'coding:' + codingLanguage : format,
            resolved.id,
            modelName,
            settings.ai.temperature,
            language,
            script,
            resumeId,
            history.length,
          ]),
        )
        .digest('hex');
      if (!msg.force) {
        const hit = this.cache.get(cacheKey);
        if (hit) {
          this.cache.delete(cacheKey);
          this.cache.set(cacheKey, hit); // LRU bump
          for (let i = 0; i < hit.text.length; i += 48) {
            if (signal.aborted) break;
            emit({ type: 'answer.delta', id: msg.id, text: hit.text.slice(i, i + 48) });
          }
          if (signal.aborted) return void emit({ type: 'answer.cancelled', id: msg.id });
          emit({ type: 'answer.done', id: msg.id, turnId: null, latencyMs: Date.now() - t0, firstTokenMs: 0, cached: true });
          return;
        }
      }

      // --- prompt
      const system = useCodingPrompt
        ? buildCodingSystemPrompt({ codingLanguage, language, script })
        : buildSystemPrompt({ format, category, language, script, resumeText });
      const userContent = useCodingPrompt ? `Language: ${codingLanguage}\n\nProblem:\n${question}` : question;
      const messages = buildMessages(system, history, userContent);

      // --- stream
      let full = '';
      let firstTokenMs: number | null = null;
      for await (const delta of resolved.provider.stream(messages, {
        model: modelName,
        temperature: settings.ai.temperature,
        maxTokens: maxTokensFor(format, settings.ai.maxTokens, useCodingPrompt),
        signal,
      })) {
        if (firstTokenMs === null) firstTokenMs = Date.now() - t0;
        full += delta;
        emit({ type: 'answer.delta', id: msg.id, text: delta });
      }
      if (signal.aborted) return void emit({ type: 'answer.cancelled', id: msg.id });
      if (!full.trim()) throw new ProviderError('The model returned an empty answer. Try again or pick another model.', undefined, 'server');

      // --- persist + remember
      const latencyMs = Date.now() - t0;
      let turnId: number | null = null;
      if (settings.privacy.storeHistory) {
        turnId = this.store.addTurn({
          sessionId,
          question,
          answer: full,
          category,
          language,
          format: useCodingPrompt ? 'detailed' : format,
          model: modelName,
          provider: resolved.id,
          latencyMs,
          firstTokenMs,
        });
      }
      this.remember(sessionId, { question, answer: spokenText(full) });
      this.cache.set(cacheKey, { text: full, category, language });
      while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value as string);

      emit({ type: 'answer.done', id: msg.id, turnId, latencyMs, firstTokenMs, cached: false });
      log.info(`answer ok id=${msg.id} cat=${category} fmt=${format} model=${modelName} ttft=${firstTokenMs}ms total=${latencyMs}ms`);
    } catch (e) {
      if (signal.aborted || isAbort(e)) {
        emit({ type: 'answer.cancelled', id: msg.id });
        return;
      }
      const message = e instanceof Error ? e.message : String(e);
      log.warn(`answer failed id=${msg.id}: ${message}`);
      emit({ type: 'answer.error', id: msg.id, message });
    }
  }

  clearContext(sessionId?: number): void {
    if (sessionId === undefined) this.contexts.clear();
    else this.contexts.delete(sessionId);
    this.cache.clear();
  }

  private history(sessionId: number, n: number): HistoryTurn[] {
    if (n <= 0) return [];
    let ctx = this.contexts.get(sessionId);
    if (!ctx) {
      // Resume an existing session after an app restart.
      ctx = this.store.recentTurns(sessionId, 12).map((t) => ({ question: t.question, answer: spokenText(t.answer) }));
      this.contexts.set(sessionId, ctx);
    }
    return ctx.slice(-n);
  }

  private remember(sessionId: number, turn: HistoryTurn): void {
    const ctx = this.contexts.get(sessionId) ?? [];
    ctx.push({ question: turn.question, answer: turn.answer.slice(0, 700) });
    while (ctx.length > 12) ctx.shift();
    this.contexts.set(sessionId, ctx);
  }
}
