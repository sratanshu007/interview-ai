# Architecture

## Process model

```
┌────────────────────────── Electron main process ──────────────────────────┐
│ main.ts   window (compact/expanded), app:// protocol + CSP, permissions,   │
│           IPC (validated sender), master key (safeStorage)                 │
│ ┌──────────────── embedded backend (src/server, 127.0.0.1:random) ───────┐ │
│ │ HTTP REST + WebSocket   ← Bearer token (random per launch)             │ │
│ │ AnswerEngine → ModelManager → provider (Ollama / OpenAI-compat /       │ │
│ │                               Anthropic / Gemini)  ── streaming ──►    │ │
│ │ Store (SQLite, AES-256-GCM columns)  ·  resume extract/parse  ·  STT   │ │
│ └────────────────────────────────────────────────────────────────────────┘ │
└───────────────▲────────────────────────────────────────────────────────────┘
        preload (contextBridge: window, mic, saveText, openExternal)
┌───────────────┴──────────── sandboxed renderer (React 19) ─────────────────┐
│ controller: state store + WebSocket + listening pipeline                   │
│ MicCapture (AudioWorklet 16 kHz) → Segmenter (VAD) → Transcriber           │
│    ├ LocalWhisper  (Web Worker, transformers.js + onnxruntime-web WASM)    │
│    └ CloudWhisper  (POST /api/stt → provider /audio/transcriptions)        │
│ → QuestionAccumulator → ask over WebSocket → streamed answer cards         │
└────────────────────────────────────────────────────────────────────────────┘
```

The backend lives inside the main process so the app is a single self-contained binary with no separate server to install. It listens on loopback only and every HTTP request / WebSocket upgrade must carry the per-launch token **and** an allowed `Origin`.

## Real-time question pipeline

1. **Capture** — consent dialog → OS permission (`systemPreferences.askForMediaAccess` on macOS) → `getUserMedia` (audio only; Electron’s permission handler grants nothing else). AudioWorklet forwards 1024-sample blocks at 16 kHz.
2. **Segment** — `Segmenter` (`src/shared/audio.ts`): adaptive noise floor, 3-frame onset, 300 ms pre-roll, configurable end-of-speech silence, 20 s max segment, discards clicks < 400 ms.
3. **Transcribe** — segments are queued and transcribed strictly in order off the UI thread (Whisper worker or cloud). Audio buffers are transferred to the worker and dropped afterwards; nothing is written to disk.
4. **Detect questions** — `QuestionAccumulator` (`src/shared/question.ts`) merges consecutive segments (a question split by a pause), filters Whisper hallucinations (“Thank you.”), recognises English / Hinglish / Devanagari question forms and imperatives (“Explain…”, “बताइए”), and emits when the sentence is complete or after a wait if it looks cut off.
5. **Classify** — `classifyQuestion` (weighted keyword/pattern rules, zero latency) → one of 10 categories (+ general). Coding questions switch to the coding prompt; language is inferred (“in Java”).
6. **Answer** — `AnswerEngine`: language detection → prompt (category guidance, length format, resume rules, history) → provider stream → `answer.delta` events. Conversation context is kept per session (last N turns, spoken part only). Identical questions are served from an LRU cache.
7. **Display** — the renderer parses the partial text on every frame (`parseAnswer`) so sections appear as they stream; follow-ups are clickable.

Cancellation: a `cancel` message (or auto-interrupt on a new question) aborts the `AbortController`, which aborts the upstream `fetch`; partial answers are not stored.

## Providers

`createProvider(protocol, …)` returns an `LLMProvider` with `stream`, `listModels`, `test`. Protocols: `ollama` (NDJSON `/api/chat`), `openai` (SSE `/chat/completions`; used for OpenAI, OpenRouter, Groq, LM Studio, llama.cpp, vLLM, custom), `anthropic` (`/v1/messages` SSE), `gemini` (`streamGenerateContent?alt=sse`, key in header). HTTP errors are mapped to friendly messages and scrubbed of secrets. The OpenAI adapter adapts to newer models that reject `max_tokens`/`temperature` by retrying once with compatible parameters.

## Settings & validation

`mergeSettings` (shared) validates and clamps every field of an untrusted settings patch (ranges, enums, URL schemes), so the stored settings are always valid. Settings contain **no secrets**; API keys live only in the `credentials` table.

## Window modes

One `BrowserWindow`, two modes: **compact** (440×720, frameless, optionally always-on-top, adjustable opacity) and **expanded** (1280×820 dashboard). Bounds per mode are persisted. The window is never hidden from screen capture.
