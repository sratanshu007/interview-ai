import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Vault } from '../security/vault';
import { MIGRATIONS } from './schema';
import { defaultSettings, mergeSettings } from '../../shared/settings';
import { registerSecret, unregisterSecret } from '../logger';
import type {
  AnswerFormat,
  AppSettings,
  Category,
  Lang,
  ProviderId,
  ResumeProfile,
  ResumeRecord,
  SessionRecord,
  TurnRecord,
} from '../../shared/types';

export interface NewTurn {
  sessionId: number;
  question: string;
  answer: string;
  category: Category;
  language: Lang;
  format: AnswerFormat;
  model: string;
  provider: string;
  latencyMs: number;
  firstTokenMs: number | null;
}

type Row = Record<string, string | number | null>;

const now = () => new Date().toISOString();

export class Store {
  readonly db: DatabaseSync;

  constructor(
    readonly dbPath: string,
    private readonly vault: Vault,
  ) {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');
    this.migrate();
  }

  private migrate(): void {
    const current = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(MIGRATIONS[v]);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    }
  }

  close(): void {
    this.db.close();
  }

  // ------------------------------------------------------------------ settings

  getSettings(): AppSettings {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'app'").get() as Row | undefined;
    if (!row) return defaultSettings();
    try {
      return mergeSettings(defaultSettings(), JSON.parse(String(row.value)));
    } catch {
      return defaultSettings();
    }
  }

  updateSettings(patch: unknown): AppSettings {
    const next = mergeSettings(this.getSettings(), patch);
    this.db
      .prepare(
        "INSERT INTO settings(key, value, updated_at) VALUES('app', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      )
      .run(JSON.stringify(next), now());
    return next;
  }

  // --------------------------------------------------------------- credentials

  setCredential(provider: ProviderId, secret: string): void {
    const trimmed = secret.trim();
    if (!trimmed) throw new Error('API key is empty');
    const old = this.getCredential(provider);
    if (old) unregisterSecret(old);
    registerSecret(trimmed);
    const hint = '••••' + trimmed.slice(-4);
    this.db
      .prepare(
        'INSERT INTO credentials(provider, secret_enc, hint, updated_at) VALUES(?,?,?,?) ON CONFLICT(provider) DO UPDATE SET secret_enc = excluded.secret_enc, hint = excluded.hint, updated_at = excluded.updated_at',
      )
      .run(provider, this.vault.encrypt(trimmed), hint, now());
  }

  getCredential(provider: ProviderId): string | null {
    const row = this.db.prepare('SELECT secret_enc FROM credentials WHERE provider = ?').get(provider) as Row | undefined;
    if (!row) return null;
    try {
      const secret = this.vault.decrypt(String(row.secret_enc));
      registerSecret(secret);
      return secret;
    } catch {
      return null;
    }
  }

  credentialInfo(provider: ProviderId): { hasKey: boolean; hint: string | null } {
    const row = this.db.prepare('SELECT hint FROM credentials WHERE provider = ?').get(provider) as Row | undefined;
    return { hasKey: !!row, hint: row ? String(row.hint ?? '') : null };
  }

  deleteCredential(provider: ProviderId): void {
    const old = this.getCredential(provider);
    if (old) unregisterSecret(old);
    this.db.prepare('DELETE FROM credentials WHERE provider = ?').run(provider);
  }

  /** Registers every stored key with the log redactor (call once at startup). */
  primeSecretRedaction(): void {
    const rows = this.db.prepare('SELECT provider FROM credentials').all() as Row[];
    for (const r of rows) this.getCredential(String(r.provider) as ProviderId);
  }

  // ------------------------------------------------------------------- resumes

  addResume(fileName: string, profile: ResumeProfile, rawText: string, activate = true): ResumeRecord {
    const ts = now();
    if (activate) this.db.exec('UPDATE resumes SET active = 0');
    const res = this.db
      .prepare(
        'INSERT INTO resumes(file_name, profile_enc, raw_text_enc, char_count, active, created_at) VALUES(?,?,?,?,?,?)',
      )
      .run(fileName, this.vault.encrypt(JSON.stringify(profile)), this.vault.encrypt(rawText), rawText.length, activate ? 1 : 0, ts);
    return this.getResume(Number(res.lastInsertRowid))!;
  }

  private rowToResume(r: Row): ResumeRecord {
    return {
      id: Number(r.id),
      fileName: String(r.file_name),
      active: r.active === 1,
      createdAt: String(r.created_at),
      charCount: Number(r.char_count),
      profile: JSON.parse(this.vault.decrypt(String(r.profile_enc))) as ResumeProfile,
    };
  }

  getResume(id: number): ResumeRecord | null {
    const r = this.db.prepare('SELECT * FROM resumes WHERE id = ?').get(id) as Row | undefined;
    return r ? this.rowToResume(r) : null;
  }

  listResumes(): ResumeRecord[] {
    return (this.db.prepare('SELECT * FROM resumes ORDER BY id DESC').all() as Row[]).map((r) => this.rowToResume(r));
  }

  getActiveResume(): ResumeRecord | null {
    const r = this.db.prepare('SELECT * FROM resumes WHERE active = 1 ORDER BY id DESC LIMIT 1').get() as Row | undefined;
    return r ? this.rowToResume(r) : null;
  }

  setActiveResume(id: number): boolean {
    if (!this.getResume(id)) return false;
    this.db.exec('UPDATE resumes SET active = 0');
    this.db.prepare('UPDATE resumes SET active = 1 WHERE id = ?').run(id);
    return true;
  }

  deleteResume(id: number): void {
    this.db.prepare('DELETE FROM resumes WHERE id = ?').run(id);
  }

  // ------------------------------------------------------------------ sessions

  createSession(title: string, mode: SessionRecord['mode'] = 'live'): SessionRecord {
    const ts = now();
    const res = this.db.prepare('INSERT INTO sessions(title, mode, started_at) VALUES(?,?,?)').run(title, mode, ts);
    return this.getSession(Number(res.lastInsertRowid))!;
  }

  private rowToSession(r: Row): SessionRecord {
    return {
      id: Number(r.id),
      title: String(r.title),
      mode: String(r.mode) as SessionRecord['mode'],
      startedAt: String(r.started_at),
      endedAt: r.ended_at ? String(r.ended_at) : null,
      turnCount: Number(r.turn_count ?? 0),
    };
  }

  getSession(id: number): SessionRecord | null {
    const r = this.db
      .prepare('SELECT s.*, (SELECT COUNT(*) FROM turns t WHERE t.session_id = s.id) AS turn_count FROM sessions s WHERE s.id = ?')
      .get(id) as Row | undefined;
    return r ? this.rowToSession(r) : null;
  }

  listSessions(limit = 100): SessionRecord[] {
    return (
      this.db
        .prepare(
          'SELECT s.*, (SELECT COUNT(*) FROM turns t WHERE t.session_id = s.id) AS turn_count FROM sessions s ORDER BY s.id DESC LIMIT ?',
        )
        .all(limit) as Row[]
    ).map((r) => this.rowToSession(r));
  }

  renameSession(id: number, title: string): void {
    this.db.prepare('UPDATE sessions SET title = ? WHERE id = ?').run(title.slice(0, 120), id);
  }

  endSession(id: number): void {
    this.db.prepare('UPDATE sessions SET ended_at = ? WHERE id = ? AND ended_at IS NULL').run(now(), id);
  }

  deleteSession(id: number): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  }

  // --------------------------------------------------------------------- turns

  addTurn(t: NewTurn): number {
    const res = this.db
      .prepare(
        'INSERT INTO turns(session_id, question_enc, answer_enc, category, language, format, model, provider, latency_ms, first_token_ms, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      )
      .run(
        t.sessionId,
        this.vault.encrypt(t.question),
        this.vault.encrypt(t.answer),
        t.category,
        t.language,
        t.format,
        t.model,
        t.provider,
        Math.round(t.latencyMs),
        t.firstTokenMs === null ? null : Math.round(t.firstTokenMs),
        now(),
      );
    return Number(res.lastInsertRowid);
  }

  private rowToTurn(r: Row): TurnRecord {
    return {
      id: Number(r.id),
      sessionId: Number(r.session_id),
      question: this.vault.decrypt(String(r.question_enc)),
      answer: this.vault.decrypt(String(r.answer_enc)),
      category: String(r.category) as Category,
      language: String(r.language) as Lang,
      format: String(r.format) as AnswerFormat,
      model: String(r.model),
      latencyMs: Number(r.latency_ms),
      createdAt: String(r.created_at),
    };
  }

  listTurns(sessionId: number): TurnRecord[] {
    return (this.db.prepare('SELECT * FROM turns WHERE session_id = ? ORDER BY id ASC').all(sessionId) as Row[]).map((r) =>
      this.rowToTurn(r),
    );
  }

  recentTurns(sessionId: number, n: number): TurnRecord[] {
    if (n <= 0) return [];
    const rows = this.db.prepare('SELECT * FROM turns WHERE session_id = ? ORDER BY id DESC LIMIT ?').all(sessionId, n) as Row[];
    return rows.map((r) => this.rowToTurn(r)).reverse();
  }

  deleteTurn(id: number): void {
    this.db.prepare('DELETE FROM turns WHERE id = ?').run(id);
  }

  exportSessionMarkdown(sessionId: number): string | null {
    const s = this.getSession(sessionId);
    if (!s) return null;
    const lines = [`# ${s.title}`, '', `Started: ${s.startedAt}`, ''];
    for (const t of this.listTurns(sessionId)) {
      lines.push(`## Q: ${t.question}`, '', `_${t.category} · ${t.format} · ${t.model}_`, '', t.answer, '');
    }
    return lines.join('\n');
  }

  /** Deletes history, resumes and stored keys. Settings are kept. */
  clearAllUserData(): void {
    this.db.exec('DELETE FROM turns; DELETE FROM sessions; DELETE FROM resumes; DELETE FROM credentials;');
  }
}
