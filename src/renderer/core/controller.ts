import { useSyncExternalStore } from 'react';
import { Segmenter } from '../../shared/audio';
import type { BootConfig, WindowMode, WindowState } from '../../shared/ipc';
import { PROVIDERS } from '../../shared/providers';
import { QuestionAccumulator } from '../../shared/question';
import type { AskMessage, ServerEvent } from '../../shared/protocol';
import { activeProviderId } from '../../shared/settings';
import type {
  AnswerFormat,
  AppSettings,
  Category,
  CodingLanguage,
  ConnectionTestResult,
  Lang,
  ProviderConfig,
  ProviderId,
  ProviderStatus,
  ResumeRecord,
  SessionRecord,
  TurnRecord,
} from '../../shared/types';
import { MicCapture, MicError } from '../audio/capture';
import { CloudWhisper, LocalWhisper } from '../audio/transcriber';
import type { Transcriber } from '../audio/transcriber';
import { Api, WsConnection } from './api';

export type View = 'live' | 'coding' | 'history' | 'resume' | 'models' | 'settings';
export type MicState = 'idle' | 'starting' | 'listening' | 'error';

export interface AnswerCard {
  id: string;
  kind: 'interview' | 'coding';
  origin: 'voice' | 'typed' | 'followup' | 'history';
  question: string;
  category: Category | null;
  language: Lang | null;
  format: AnswerFormat;
  codingLanguage?: CodingLanguage;
  status: 'queued' | 'streaming' | 'done' | 'error' | 'cancelled';
  text: string;
  model: string;
  provider: string;
  latencyMs: number | null;
  firstTokenMs: number | null;
  cached: boolean;
  error: string | null;
  sessionId: number | null;
  createdAt: number;
}

export interface TranscriptLine {
  id: number;
  text: string;
  at: number;
  kind: 'speech' | 'question' | 'typed';
}

export interface PendingQuestion {
  id: string;
  text: string;
  language: Lang;
  at: number;
}

export interface Toast {
  id: number;
  kind: 'error' | 'info' | 'success';
  message: string;
}

export interface SttState {
  phase: 'idle' | 'loading' | 'ready' | 'error';
  progress: number;
  message: string;
}

export interface AppState {
  ready: boolean;
  bootError: string | null;
  boot: BootConfig | null;
  win: WindowState;
  connection: 'connecting' | 'open' | 'closed';
  settings: AppSettings | null;
  providers: ProviderStatus[];
  resumes: ResumeRecord[];
  sessions: SessionRecord[];
  view: View;
  mic: MicState;
  micError: string | null;
  level: number;
  speaking: boolean;
  stt: SttState;
  transcribing: number;
  transcript: TranscriptLine[];
  pending: PendingQuestion[];
  cards: AnswerCard[];
  sessionId: number | null;
  codingSessionId: number | null;
  consentOpen: boolean;
  toasts: Toast[];
  announce: string;
  theme: 'dark' | 'light';
}

const initialState: AppState = {
  ready: false,
  bootError: null,
  boot: null,
  win: { mode: 'compact', alwaysOnTop: true, opacity: 1 },
  connection: 'connecting',
  settings: null,
  providers: [],
  resumes: [],
  sessions: [],
  view: 'live',
  mic: 'idle',
  micError: null,
  level: 0,
  speaking: false,
  stt: { phase: 'idle', progress: 0, message: '' },
  transcribing: 0,
  transcript: [],
  pending: [],
  cards: [],
  sessionId: null,
  codingSessionId: null,
  consentOpen: false,
  toasts: [],
  announce: '',
  theme: 'dark',
};

const MAX_CARDS = 60;
const MAX_TRANSCRIPT = 40;
const THEME_KEY = 'interviewai.theme';

let uid = 0;
const newId = (p: string) => `${p}${Date.now().toString(36)}${(uid++).toString(36)}`;

class Controller {
  state: AppState = initialState;
  private listeners = new Set<() => void>();
  private notifyQueued = false;
  private api: Api | null = null;
  private ws: WsConnection | null = null;
  private mic = new MicCapture();
  private segmenter: Segmenter | null = null;
  private transcriber: Transcriber | null = null;
  private transcriberKey = '';
  private accumulator = new QuestionAccumulator();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private sttQueue: Promise<void> = Promise.resolve();
  private lineId = 0;
  private toastId = 0;
  private lastLevelAt = 0;
  private listenGeneration = 0;
  private pendingConsentStart = false;

  // ---------------------------------------------------------------- store plumbing
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = (): AppState => this.state;

  private set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    this.scheduleNotify();
  }

  /** Coalesces rapid updates (streaming tokens, level meter) into one notification per frame. */
  private scheduleNotify(): void {
    if (this.notifyQueued) return;
    this.notifyQueued = true;
    const run = () => {
      this.notifyQueued = false;
      for (const l of this.listeners) l();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  // ----------------------------------------------------------------------- startup
  async init(): Promise<void> {
    try {
      let theme: 'dark' | 'light' = 'dark';
      try {
        theme = localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
      } catch {
        /* storage unavailable */
      }
      this.applyTheme(theme);

      const boot = await window.desktop.boot();
      const win = await window.desktop.window.getState();
      this.api = new Api(boot.port, boot.token);
      this.set({ boot, win });
      this.ws = this.api.socket({
        onEvent: (e) => this.onServerEvent(e),
        onState: (s) => this.set({ connection: s }),
      });
      await this.refreshAll();
      this.set({ ready: true });
      document.title = 'InterviewAI';
    } catch (e) {
      this.set({ bootError: e instanceof Error ? e.message : String(e) });
    }
  }

  async refreshAll(): Promise<void> {
    const api = this.requireApi();
    const [settings, providers, resumes, sessions] = await Promise.all([api.getSettings(), api.providers(), api.resumes(), api.sessions()]);
    this.set({ settings, providers, resumes, sessions });
  }

  private requireApi(): Api {
    if (!this.api) throw new Error('Backend not ready');
    return this.api;
  }

  // -------------------------------------------------------------------- UI helpers
  setView(view: View): void {
    this.set({ view });
  }

  toast(kind: Toast['kind'], message: string): void {
    const id = ++this.toastId;
    this.set({ toasts: [...this.state.toasts, { id, kind, message }].slice(-4) });
    setTimeout(() => this.dismissToast(id), kind === 'error' ? 9000 : 4000);
  }
  dismissToast(id: number): void {
    this.set({ toasts: this.state.toasts.filter((t) => t.id !== id) });
  }
  private fail(e: unknown): void {
    this.toast('error', e instanceof Error ? e.message : String(e));
  }

  applyTheme(theme: 'dark' | 'light'): void {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* ignore */
    }
    this.set({ theme });
  }

  async setWindowMode(mode: WindowMode): Promise<void> {
    const win = await window.desktop.window.setMode(mode);
    this.set({ win });
  }
  async setAlwaysOnTop(on: boolean): Promise<void> {
    this.set({ win: await window.desktop.window.setAlwaysOnTop(on) });
  }
  async setOpacity(o: number): Promise<void> {
    this.set({ win: await window.desktop.window.setOpacity(o) });
  }

  // --------------------------------------------------------------------- settings
  async updateSettings(patch: unknown): Promise<void> {
    try {
      const settings = await this.requireApi().putSettings(patch);
      this.set({ settings });
    } catch (e) {
      this.fail(e);
    }
  }

  // ----------------------------------------------------------------------- listening
  async toggleListening(): Promise<void> {
    if (this.state.mic === 'listening' || this.state.mic === 'starting') this.stopListening();
    else await this.startListening();
  }

  acceptConsent(): void {
    this.set({ consentOpen: false });
    void this.updateSettings({ privacy: { micConsentAccepted: true } }).then(() => {
      if (this.pendingConsentStart) {
        this.pendingConsentStart = false;
        void this.startListening();
      }
    });
  }
  declineConsent(): void {
    this.pendingConsentStart = false;
    this.set({ consentOpen: false });
  }
  async revokeConsent(): Promise<void> {
    this.stopListening();
    await this.updateSettings({ privacy: { micConsentAccepted: false } });
  }

  private buildTranscriber(s: AppSettings): { t: Transcriber; key: string } {
    if (s.speech.engine === 'local-whisper') {
      return { t: new LocalWhisper(s.speech.whisperModel), key: `local:${s.speech.whisperModel}` };
    }
    const pid = s.speech.cloudProviderId;
    const info = PROVIDERS[pid];
    const hasKey = () => !info.requiresKey || (this.state.providers.find((p) => p.id === pid)?.hasKey ?? false);
    return { t: new CloudWhisper(this.requireApi(), hasKey, info.label), key: `cloud:${pid}:${s.speech.cloudModel}` };
  }

  async startListening(): Promise<void> {
    const s = this.state.settings;
    if (!s || this.state.mic === 'listening' || this.state.mic === 'starting') return;
    if (!s.privacy.micConsentAccepted) {
      this.pendingConsentStart = true;
      this.set({ consentOpen: true });
      return;
    }
    const gen = ++this.listenGeneration;
    this.set({ mic: 'starting', micError: null });
    try {
      const access = await window.desktop.mic.requestAccess();
      if (access === 'denied' || access === 'restricted') {
        throw new MicError('Microphone access is blocked by your operating system. Allow InterviewAI in the system privacy settings and try again.', 'denied');
      }

      // speech engine
      const { t, key } = this.buildTranscriber(s);
      if (this.transcriber && this.transcriberKey !== key) {
        this.transcriber.dispose();
        this.transcriber = null;
      }
      if (!this.transcriber) {
        this.transcriber = t;
        this.transcriberKey = key;
      }
      this.set({ stt: { phase: 'loading', progress: 0, message: s.speech.engine === 'local-whisper' ? 'Loading Whisper model…' : 'Checking speech service…' } });
      await this.transcriber.prepare((p) => this.set({ stt: { phase: 'loading', progress: p, message: `Downloading Whisper model… ${Math.round(p * 100)}%` } }));
      if (gen !== this.listenGeneration) return;
      this.set({ stt: { phase: 'ready', progress: 1, message: '' } });

      // microphone
      this.segmenter = new Segmenter({ silenceMs: s.speech.silenceMs });
      this.accumulator.reset();
      this.mic.onEnded = () => {
        this.toast('error', 'The microphone was disconnected.');
        this.stopListening();
      };
      await this.mic.start(s.speech.inputDeviceId, (pcm) => this.onAudio(pcm));
      if (gen !== this.listenGeneration) {
        this.mic.stop();
        return;
      }
      this.tickTimer = setInterval(() => this.onTick(), 400);
      this.set({ mic: 'listening' });
      document.title = '● Listening — InterviewAI';
      this.set({ announce: 'Microphone is on. Listening for questions.' });
    } catch (e) {
      if (gen !== this.listenGeneration) return;
      this.mic.stop();
      const message = e instanceof Error ? e.message : String(e);
      this.set({ mic: 'error', micError: message, stt: { phase: this.state.stt.phase === 'loading' ? 'error' : this.state.stt.phase, progress: 0, message } });
      this.toast('error', message);
    }
  }

  stopListening(): void {
    this.listenGeneration++;
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
    // Transcribe the last words that were still being spoken.
    const tail = this.segmenter?.flush();
    if (tail) this.enqueueTranscription(tail);
    this.mic.onEnded = null;
    this.mic.stop();
    this.segmenter = null;
    this.set({ mic: 'idle', level: 0, speaking: false, micError: null, announce: 'Microphone is off.' });
    document.title = 'InterviewAI';
  }

  private onAudio(pcm: Float32Array): void {
    const seg = this.segmenter;
    if (!seg) return;
    const done = seg.push(pcm);
    const now = performance.now();
    if (now - this.lastLevelAt > 80) {
      this.lastLevelAt = now;
      if (Math.abs(seg.level - this.state.level) > 0.002 || seg.speaking !== this.state.speaking) this.set({ level: seg.level, speaking: seg.speaking });
    }
    for (const u of done) this.enqueueTranscription(u);
  }

  /** Speech is transcribed strictly in order, off the UI thread. */
  private enqueueTranscription(audio: Float32Array): void {
    const t = this.transcriber;
    const s = this.state.settings;
    if (!t || !s) return;
    this.set({ transcribing: this.state.transcribing + 1 });
    this.sttQueue = this.sttQueue.then(async () => {
      try {
        const text = (await t.transcribe(audio, s.speech.language)).trim();
        if (text) this.onTranscript(text);
      } catch (e) {
        if (!(e instanceof Error && e.message === 'Stopped')) this.fail(new Error(`Speech recognition failed: ${e instanceof Error ? e.message : String(e)}`));
      } finally {
        this.set({ transcribing: Math.max(0, this.state.transcribing - 1) });
      }
    });
  }

  private onTranscript(text: string): void {
    const now = Date.now();
    const q = this.accumulator.push(text, now);
    this.addLine(text, q ? 'question' : 'speech');
    if (q) this.onQuestion(q.text, q.language);
  }

  private onTick(): void {
    const q = this.accumulator.tick(Date.now());
    if (q) this.onQuestion(q.text, q.language);
  }

  private addLine(text: string, kind: TranscriptLine['kind']): void {
    const line: TranscriptLine = { id: ++this.lineId, text, at: Date.now(), kind };
    this.set({ transcript: [...this.state.transcript, line].slice(-MAX_TRANSCRIPT) });
  }

  private onQuestion(text: string, language: Lang): void {
    const s = this.state.settings;
    if (s?.answer.autoAnswer) this.ask(text, { origin: 'voice' });
    else this.set({ pending: [...this.state.pending, { id: newId('p'), text, language, at: Date.now() }].slice(-8) });
    this.set({ announce: `Question detected: ${text}` });
  }

  answerPending(id: string): void {
    const p = this.state.pending.find((x) => x.id === id);
    if (!p) return;
    this.set({ pending: this.state.pending.filter((x) => x.id !== id) });
    this.ask(p.text, { origin: 'voice' });
  }
  dismissPending(id: string): void {
    this.set({ pending: this.state.pending.filter((x) => x.id !== id) });
  }

  clearTranscript(): void {
    this.accumulator.reset();
    this.set({ transcript: [], pending: [] });
  }

  // ------------------------------------------------------------------------ answers
  ask(
    question: string,
    opts: { kind?: 'interview' | 'coding'; origin?: AnswerCard['origin']; format?: AnswerFormat; codingLanguage?: CodingLanguage; force?: boolean } = {},
  ): string | null {
    const q = question.trim();
    if (!q) return null;
    if (!this.ws?.isOpen) {
      this.toast('error', 'Not connected to the backend yet. Try again in a moment.');
      return null;
    }
    const kind = opts.kind ?? 'interview';
    const s = this.state.settings;
    const id = newId('q');
    const card: AnswerCard = {
      id,
      kind,
      origin: opts.origin ?? 'typed',
      question: q,
      category: kind === 'coding' ? 'coding' : null,
      language: null,
      format: opts.format ?? s?.answer.format ?? 'normal',
      codingLanguage: opts.codingLanguage,
      status: 'queued',
      text: '',
      model: '',
      provider: '',
      latencyMs: null,
      firstTokenMs: null,
      cached: false,
      error: null,
      sessionId: null,
      createdAt: Date.now(),
    };
    // Auto-interrupt: the server cancels the running interview answer, mirror that locally.
    let cards = this.state.cards;
    if (kind === 'interview' && s?.answer.autoInterrupt) {
      cards = cards.map((c) => (c.kind === 'interview' && (c.status === 'streaming' || c.status === 'queued') ? { ...c, status: 'cancelled' as const } : c));
    }
    this.set({ cards: [card, ...cards].slice(0, MAX_CARDS) });
    if (opts.origin === 'typed' || opts.origin === 'followup') this.addLine(q, 'typed');

    const msg: AskMessage = {
      type: 'ask',
      id,
      kind,
      question: q,
      sessionId: kind === 'coding' ? this.state.codingSessionId : this.state.sessionId,
      format: opts.format,
      codingLanguage: opts.codingLanguage,
      force: opts.force,
    };
    this.ws.send(msg);
    return id;
  }

  regenerate(cardId: string, format?: AnswerFormat): void {
    const c = this.state.cards.find((x) => x.id === cardId);
    if (!c) return;
    this.ask(c.question, { kind: c.kind, origin: c.origin, format: format ?? c.format, codingLanguage: c.codingLanguage, force: true });
  }

  cancel(id: string): void {
    this.ws?.send({ type: 'cancel', id });
  }
  cancelAll(): void {
    for (const c of this.state.cards) if (c.status === 'streaming' || c.status === 'queued') this.cancel(c.id);
  }

  removeCard(id: string): void {
    this.cancel(id);
    this.set({ cards: this.state.cards.filter((c) => c.id !== id) });
  }

  private patchCard(id: string, fn: (c: AnswerCard) => AnswerCard): void {
    let hit = false;
    const cards = this.state.cards.map((c) => {
      if (c.id !== id) return c;
      hit = true;
      return fn(c);
    });
    if (hit) this.set({ cards });
  }

  private onServerEvent(e: ServerEvent): void {
    switch (e.type) {
      case 'answer.start': {
        this.patchCard(e.id, (c) => ({ ...c, status: 'streaming', category: e.category, language: e.language, format: e.format, model: e.model, provider: e.provider, sessionId: e.sessionId }));
        const card = this.state.cards.find((c) => c.id === e.id);
        if (card?.kind === 'coding') {
          if (this.state.codingSessionId !== e.sessionId) this.set({ codingSessionId: e.sessionId });
        } else if (this.state.sessionId !== e.sessionId) this.set({ sessionId: e.sessionId });
        break;
      }
      case 'answer.delta':
        this.patchCard(e.id, (c) => ({ ...c, text: c.text + e.text }));
        break;
      case 'answer.done':
        this.patchCard(e.id, (c) => ({ ...c, status: 'done', latencyMs: e.latencyMs, firstTokenMs: e.firstTokenMs, cached: e.cached }));
        this.set({ announce: 'Answer ready.' });
        void this.refreshSessions();
        break;
      case 'answer.cancelled':
        this.patchCard(e.id, (c) => ({ ...c, status: 'cancelled' }));
        break;
      case 'answer.error':
        this.patchCard(e.id, (c) => ({ ...c, status: 'error', error: e.message }));
        this.toast('error', e.message);
        break;
      case 'hello':
        break;
    }
  }

  private async refreshSessions(): Promise<void> {
    try {
      this.set({ sessions: await this.requireApi().sessions() });
    } catch {
      /* non-critical */
    }
  }

  async newSession(): Promise<void> {
    this.cancelAll();
    const ids = [this.state.sessionId, this.state.codingSessionId].filter((x): x is number => x !== null);
    try {
      for (const id of ids) await this.requireApi().endSession(id);
    } catch {
      /* ignore */
    }
    this.accumulator.reset();
    this.set({ cards: [], transcript: [], pending: [], sessionId: null, codingSessionId: null });
    await this.refreshSessions();
    this.toast('success', 'Started a new interview session. Conversation context was reset.');
  }

  // ------------------------------------------------------------------ providers
  async refreshProviders(): Promise<void> {
    try {
      this.set({ providers: await this.requireApi().providers() });
    } catch (e) {
      this.fail(e);
    }
  }
  async saveKey(id: ProviderId, key: string): Promise<boolean> {
    try {
      await this.requireApi().saveKey(id, key);
      await this.refreshProviders();
      this.toast('success', `API key saved for ${PROVIDERS[id].label}. It is stored encrypted and never shown again.`);
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }
  async deleteKey(id: ProviderId): Promise<void> {
    try {
      await this.requireApi().deleteKey(id);
      await this.refreshProviders();
    } catch (e) {
      this.fail(e);
    }
  }
  async testProvider(id: ProviderId, override: Partial<ProviderConfig>): Promise<ConnectionTestResult> {
    try {
      return await this.requireApi().testProvider(id, override);
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  }
  async listModels(id: ProviderId): Promise<string[]> {
    try {
      return (await this.requireApi().listModels(id)).models;
    } catch (e) {
      this.fail(e);
      return [];
    }
  }

  // ---------------------------------------------------------------------- resumes
  async uploadResume(file: File): Promise<void> {
    try {
      await this.requireApi().uploadResume(file);
      this.set({ resumes: await this.requireApi().resumes() });
      this.toast('success', `Resume "${file.name}" analysed and set as active.`);
    } catch (e) {
      this.fail(e);
    }
  }
  async activateResume(id: number): Promise<void> {
    try {
      this.set({ resumes: await this.requireApi().activateResume(id) });
    } catch (e) {
      this.fail(e);
    }
  }
  async deleteResume(id: number): Promise<void> {
    try {
      this.set({ resumes: await this.requireApi().deleteResume(id) });
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------------------------------------------------------------------- history
  async loadTurns(sessionId: number): Promise<TurnRecord[]> {
    try {
      return await this.requireApi().turns(sessionId);
    } catch (e) {
      this.fail(e);
      return [];
    }
  }
  async renameSession(id: number, title: string): Promise<void> {
    try {
      await this.requireApi().renameSession(id, title);
      await this.refreshSessions();
    } catch (e) {
      this.fail(e);
    }
  }
  async deleteSession(id: number): Promise<void> {
    try {
      await this.requireApi().deleteSession(id);
      const patch: Partial<AppState> = {};
      if (this.state.sessionId === id) patch.sessionId = null;
      if (this.state.codingSessionId === id) patch.codingSessionId = null;
      this.set(patch);
      await this.refreshSessions();
    } catch (e) {
      this.fail(e);
    }
  }
  async deleteTurn(id: number): Promise<void> {
    try {
      await this.requireApi().deleteTurn(id);
      await this.refreshSessions();
    } catch (e) {
      this.fail(e);
    }
  }
  async exportSession(id: number): Promise<void> {
    try {
      const { markdown } = await this.requireApi().exportSession(id);
      const path = await window.desktop.saveText(`interview-session-${id}.md`, markdown);
      if (path) this.toast('success', `Exported to ${path}`);
    } catch (e) {
      this.fail(e);
    }
  }
  async clearAllData(): Promise<void> {
    try {
      this.stopListening();
      await this.requireApi().clearAllData();
      this.set({ cards: [], transcript: [], pending: [], sessionId: null, codingSessionId: null });
      await this.refreshAll();
      this.toast('success', 'All history, resumes and API keys were deleted.');
    } catch (e) {
      this.fail(e);
    }
  }

  activeProvider(): ProviderStatus | null {
    const s = this.state.settings;
    if (!s) return null;
    const id = activeProviderId(s);
    return this.state.providers.find((p) => p.id === id) ?? null;
  }
}

export const controller = new Controller();

/** Subscribe to a slice of state. The selector must return a stable reference (state field or primitive). */
export function useApp<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(controller.subscribe, () => selector(controller.getState()));
}
