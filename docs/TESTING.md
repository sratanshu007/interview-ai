# Testing

```bash
npm run typecheck      # tsc for node (main/server/shared/tests) and web (renderer)
npm test               # vitest: unit + integration (105 tests, ~4 s)
npm run build && xvfb-run -a npm run test:e2e   # real Electron app (23 checks); drop xvfb-run on macOS/Windows
E2E_EXE=release/linux-unpacked/interviewai npm run test:e2e   # same checks against a packaged build
npm run test:all       # everything above
```

Last verified: typecheck clean · 105/105 vitest · 23/23 e2e against both the source tree and the packaged Linux build.

## Layers

**Unit (`tests/unit`)**
* `shared.test.ts` — language detection (English/Devanagari/Hinglish), question detection and the accumulator (split questions, cut-off questions, hallucinations), classifier for all categories, answer-section parser (streaming, code fences), prompts, settings validation, technology dictionary.
* `audio.test.ts` — VAD segmenter (silence cut, pauses, noise, max length, flush, chunk sizes) and WAV encoder.
* `providers.test.ts` — Ollama, OpenAI-compatible, Anthropic, Gemini against fake servers: streaming, split SSE packets, auth/404/429 mapping, key scrubbing, parameter fallback, cancellation, connection test.
* `resume.test.ts` — PDF and DOCX fixtures → skills, experience, projects, education, achievements; error paths.
* `security.test.ts` — vault, tamper detection, OS-keychain/file master key, log redaction, and a raw-database scan proving nothing sensitive is stored in plaintext.

**Integration (`tests/integration/backend.test.ts`)** — the real HTTP + WebSocket server with fake Ollama / cloud / STT servers: auth + origin rules, key handling, connection tests, streamed answers, categories, context across turns, cache, the three formats, Hindi/Hinglish, coding engine, cancellation (verifies the upstream request is aborted), auto-interrupt, `storeHistory=false`, error messages, local→cloud switching, resume personalisation, cloud STT, export/delete-all, and “keys never appear in logs even when a provider echoes them”.

**End-to-end (`tests/e2e/smoke.cjs`)** — launches the real Electron app (custom `app://` protocol, CSP, sandbox) with a **fake microphone** (Chromium file-audio flag), fake Ollama and fake STT: typed and spoken questions, REC indicator, consent dialog, follow-up chips, compact→dashboard, coding view, resume upload via the file input, model test, local/cloud switch, history, settings, light theme, accessible names on icon buttons, CSP header, API-key non-exposure, token enforcement, no console/CSP errors, ONNX WASM served as `application/wasm`, and the local-Whisper failure path. Screenshots go to `$E2E_SHOTS` (default: OS temp dir).

## Manual checklist (needs real hardware/services)

These could not be automated in the authoring environment and should be run once on your machine:

1. **Local Whisper**: *Start listening* with the local engine, wait for the model download, speak an English and a Hindi question; verify transcript quality for your accent/model size.
2. **Ollama**: `ollama pull llama3.1:8b`, *Test connection*, ask a question, check first-word latency.
3. **Each cloud provider you use**: save key, *Test connection*, ask a question (the fake-server tests cover the protocol, not your account/model names).
4. **macOS / Windows**: build the installer, grant microphone permission via the OS prompt, verify the REC indicator and that the OS mic indicator turns off after stopping.
5. **Real interview setup**: confirm what the mic hears (speakers vs. headset) and pick the right input device.
