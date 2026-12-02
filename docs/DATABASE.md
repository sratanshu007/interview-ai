# Database schema

SQLite (`node:sqlite`, WAL mode, foreign keys on) at `<userData>/interviewai.db`. Migrations are an ordered array in `src/server/db/schema.ts`, applied transactionally and tracked with `PRAGMA user_version`.

Columns ending `_enc` hold **AES-256-GCM** ciphertext (`v1:` + base64 of IV‖tag‖data); everything else is non-sensitive metadata.

```sql
CREATE TABLE settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL      -- JSON, no secrets
);

CREATE TABLE credentials (
  provider TEXT PRIMARY KEY,
  secret_enc TEXT NOT NULL,                                                -- encrypted API key
  hint TEXT,                                                               -- "••••abcd" (last 4 only)
  updated_at TEXT NOT NULL
);

CREATE TABLE resumes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_name TEXT NOT NULL,
  profile_enc TEXT NOT NULL,                                               -- parsed profile JSON
  raw_text_enc TEXT NOT NULL,                                              -- extracted text
  char_count INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('live','mock','coding')),
  started_at TEXT NOT NULL, ended_at TEXT
);

CREATE TABLE turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  question_enc TEXT NOT NULL, answer_enc TEXT NOT NULL,
  category TEXT NOT NULL, language TEXT NOT NULL, format TEXT NOT NULL,
  model TEXT NOT NULL, provider TEXT NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0, first_token_ms INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_turns_session ON turns(session_id, id);
CREATE INDEX idx_sessions_started ON sessions(started_at DESC);
```

**Key management.** A random 256-bit master key is created on first run. With an OS keychain (macOS Keychain, Windows DPAPI, Linux libsecret/kwallet via Electron `safeStorage`) the key file contains only the OS-encrypted key; without one it is a `0600` file and Settings → About shows that state. A test scans the raw database bytes to prove keys, questions, answers and resume text never appear in plaintext.

**PostgreSQL.** The product is a single-user desktop app, so SQLite is used. All SQL is confined to `src/server/db/store.ts`, which is the only file to port if a Postgres deployment is ever needed.
