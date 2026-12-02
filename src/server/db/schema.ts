// SQLite schema + migrations (tracked with PRAGMA user_version).
// Sensitive columns (suffix _enc) hold AES-256-GCM ciphertext produced by the Vault.

export const MIGRATIONS: string[] = [
  // v1
  `
  CREATE TABLE settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE credentials (
    provider   TEXT PRIMARY KEY,
    secret_enc TEXT NOT NULL,
    hint       TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE resumes (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    file_name    TEXT NOT NULL,
    profile_enc  TEXT NOT NULL,
    raw_text_enc TEXT NOT NULL,
    char_count   INTEGER NOT NULL DEFAULT 0,
    active       INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL
  );

  CREATE TABLE sessions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    title      TEXT NOT NULL,
    mode       TEXT NOT NULL CHECK (mode IN ('live','mock','coding')),
    started_at TEXT NOT NULL,
    ended_at   TEXT
  );

  CREATE TABLE turns (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id     INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    question_enc   TEXT NOT NULL,
    answer_enc     TEXT NOT NULL,
    category       TEXT NOT NULL,
    language       TEXT NOT NULL,
    format         TEXT NOT NULL,
    model          TEXT NOT NULL,
    provider       TEXT NOT NULL,
    latency_ms     INTEGER NOT NULL DEFAULT 0,
    first_token_ms INTEGER,
    created_at     TEXT NOT NULL
  );
  CREATE INDEX idx_turns_session ON turns(session_id, id);
  CREATE INDEX idx_sessions_started ON sessions(started_at DESC);
  `,
];
