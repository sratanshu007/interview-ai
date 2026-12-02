# Backend API

Base URL: `http://127.0.0.1:<port>` (random port per launch; the renderer receives it from the preload `boot()` call).

**Auth:** every request needs `Authorization: Bearer <token>` (the token is generated per launch and only handed to the app window). Browser requests also need an allowed `Origin` (`app://interviewai`); other origins get `403`, a missing/invalid token `401`. CORS is enabled only for the allowed origin. Bodies: JSON ≤ 1 MB (resume ≤ 8 MB, audio ≤ 12 MB). Errors: `{ "error": "message" }`.

## REST

| Method & path | Purpose |
| --- | --- |
| `GET /api/health` | `{ ok, version, dbPath, encryption }` |
| `GET /api/settings` · `PUT /api/settings` | read / merge-validate settings (no secrets) |
| `GET /api/providers` | provider list with `hasKey`, `keyHint` (`••••1234`), config — never the key |
| `PUT /api/providers/:id/key` `{key}` | store an API key (encrypted) |
| `DELETE /api/providers/:id/key` | delete the key |
| `POST /api/providers/:id/test` `{baseUrl?, model?}` | connection test → `{ ok, message, latencyMs, models }` |
| `GET /api/providers/:id/models` | list models from the provider |
| `GET /api/sessions` · `POST /api/sessions` | list / create `{title?, mode?}` |
| `PATCH /api/sessions/:id` `{title}` · `POST /api/sessions/:id/end` · `DELETE /api/sessions/:id` | rename / end (clears context) / delete |
| `GET /api/sessions/:id/turns` · `GET /api/sessions/:id/export` | answers (decrypted) / Markdown export |
| `DELETE /api/turns/:id` | delete one answer |
| `GET /api/resumes` · `POST /api/resumes` | list / upload (raw body, header `X-File-Name`) → parsed profile |
| `PUT /api/resumes/:id/activate` · `DELETE /api/resumes/:id` | choose / delete |
| `POST /api/stt?language=en\|hi\|auto` | WAV body (16 kHz mono PCM16) → `{ text, language }` via the configured cloud/self-hosted Whisper |
| `DELETE /api/data` | delete history, resumes, keys |

Provider ids: `ollama`, `lmstudio`, `openai`, `anthropic`, `gemini`, `openrouter`, `groq`, `custom`.

## WebSocket `ws://127.0.0.1:<port>/ws?token=<token>`

Client → server

```jsonc
{ "type": "ask", "id": "q1", "kind": "interview" | "coding", "question": "…", "sessionId": 3 | null,
  "format": "short" | "normal" | "detailed", "codingLanguage": "Python", "force": true, "category": "database" }
{ "type": "cancel", "id": "q1" }
```

Server → client (all echo the request `id`)

| Event | Payload |
| --- | --- |
| `hello` | `{ version }` |
| `answer.start` | `question, category, language, format, model, provider, sessionId` |
| `answer.delta` | `text` (append) |
| `answer.done` | `turnId \| null, latencyMs, firstTokenMs, cached` |
| `answer.error` | `message` (friendly, secrets scrubbed) |
| `answer.cancelled` | — |

The server pings every 25 s and drops dead connections; pending generations are aborted when the socket closes. With `autoInterrupt` on, a new interview question cancels the running interview answer.

## Answer text format

Models are instructed to emit `## ANSWER`, `## EXPLANATION`, `## EXAMPLE`, `## TECHNICAL`, `## FOLLOWUPS` (interview) or `## PROBLEM`, `## ALGORITHM`, `## CODE`, `## TIME`, `## SPACE`, `## EDGE_CASES`, `## ALTERNATIVES`, `## FOLLOWUPS` (coding). `parseAnswer` tolerates bold/colon heading variants, ignores headings inside code fences and treats unformatted output as the answer.
