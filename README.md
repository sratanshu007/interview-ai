# InterviewAI — real-time AI interview copilot

A desktop app (Electron + React 19 + TypeScript + Tailwind CSS) that listens to interview questions through your microphone, transcribes them (Whisper), detects and classifies the question, and streams a concise, personalised answer from a **local** (Ollama / LM Studio) or **cloud** (OpenAI, Anthropic, Gemini, OpenRouter, Groq, any OpenAI-compatible endpoint) model. English and Hindi (Devanagari and Hinglish) are supported end to end.

> **Responsible use.** InterviewAI is for practice, mock interviews, technical-assessment preparation and interviews **where AI assistance is allowed**. It is deliberately transparent: the window is visible to screen sharing, a red **REC** indicator is shown whenever the microphone is open, audio is never stored, and the app does not try to hide from or interfere with any interview or proctoring platform. Follow the rules of your interviewer/platform and any recording-consent laws that apply to you.

## Features

| Area | What you get |
| --- | --- |
| Floating UI | Compact always-on-top panel (pin, opacity) + full dashboard (Live, Coding, History, Resume, AI models, Settings); dark/light theme; keyboard shortcuts; screen-reader live regions |
| Real-time pipeline | mic → 16 kHz PCM (AudioWorklet) → VAD segmentation → Whisper → question detection (merges split sentences, ignores chatter/hallucinations) → category classifier → LLM → streamed answer |
| Speech | Local Whisper (tiny/base/small, WASM, runs in a Web Worker, offline after first model download) **or** cloud/self-hosted Whisper through any OpenAI-compatible `/audio/transcriptions` endpoint |
| Answers | SHORT (2–4 sentences) · NORMAL (30–60 s) · DETAILED; direct answer, explanation, practical example, technical details, follow-up questions (click to ask); regenerate in another length; copy |
| Categories | HR, Technical, Coding, System Design, Database, Behavioral, Management, Product Management, Software Engineering, DevOps & Cloud |
| Coding engine | JavaScript, TypeScript, Python, Java, C++, SQL, React, Node.js, React Native → problem, algorithm, code, time/space complexity, edge cases, alternatives |
| Resume intelligence | PDF/DOCX upload → skills, experience, projects, education, technologies, achievements; prompts forbid inventing experience |
| Model management | Ollama + cloud providers, per-provider endpoint/model, encrypted API keys, model discovery, connection test, temperature, per-format max tokens, local/cloud switch |
| Performance | Token streaming over WebSocket, async transcription queue, answer cache, auto-interrupt and manual cancel (aborts the upstream request), bounded conversation context |
| Security | Explicit consent dialog, REC indicator, encrypted SQLite fields (AES-256-GCM), master key in OS keychain, keys never sent to the UI or logs, token-authenticated loopback API, strict CSP, sandboxed renderer |

## Requirements

* Node.js **22.13+** (uses the built-in `node:sqlite`) and npm 10+
* For local AI: [Ollama](https://ollama.com) — then `ollama pull llama3.1:8b`
* Linux only: libsecret / gnome-keyring or kwallet for OS-keychain key protection (otherwise a `0600` key file is used and the UI says so)

## Install & run

```bash
npm install          # also fetches Electron
npm run dev          # Vite + Electron with hot reload
```

First use of **local Whisper** downloads the model once from Hugging Face (tiny ≈ 40 MB, base ≈ 75 MB, small ≈ 250 MB) and caches it; afterwards speech recognition is fully offline. If you cannot download it, choose *Settings → Speech → Cloud / self-hosted*.

### First-run checklist
1. **AI models** → pick Local (Ollama) → *Test connection*. Or switch to Cloud, paste an API key, *Save key*, *Use this provider*, *Test connection*.
2. **Resume** → drop a PDF/DOCX (optional but recommended).
3. **Live interview** → *Start listening* → accept the microphone consent. Ask a question out loud (or type one).

### Keyboard shortcuts
`Ctrl/⌘+L` start/stop listening · `Ctrl/⌘+E` compact ⇄ dashboard · `Ctrl/⌘+1/2/3` short/normal/detailed · `Esc` stop generating · `Enter` ask

## Build installers

```bash
npm run build        # typecheck + renderer + main bundles (dist/)
npm run dist:mac     # .dmg + .zip   (x64 + arm64)     — build on macOS
npm run dist:win     # NSIS .exe installer (x64)       — build on Windows
npm run dist:linux   # AppImage + .deb (x64)           — build on Linux
npm run pack         # unpacked app for the current OS (release/<os>-unpacked)
```

Output goes to `release/`. Notes:

* **Build each target on its own OS** (or use the included GitHub Actions workflow `.github/workflows/build.yml`, which builds all three on tag pushes). There are no native modules, so no rebuild step is needed.
* **macOS**: the entitlements file (`build/entitlements.mac.plist`) and `NSMicrophoneUsageDescription` are already configured. For distribution outside your own machine, sign and notarize (set `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` and add `notarize` per electron-builder docs). Unsigned builds run after right-click → Open.
* **Windows**: unsigned installers trigger SmartScreen; sign with `CSC_LINK`/`CSC_KEY_PASSWORD` for distribution.
* **Linux**: the AppImage needs FUSE (`libfuse2`) on some distros; the `.deb` has no such requirement.
* Only the Linux unpacked build was produced and tested in the authoring environment; the macOS and Windows configurations are standard electron-builder setups but were not built there.

## Project layout

```
src/
  main/            Electron main process: window modes, app:// protocol + CSP, permissions, IPC, preload
  server/          Embedded backend (runs inside the main process, loopback only)
    app.ts           HTTP + WebSocket server, routes, auth, validation
    ai/              answer engine, model manager, providers (ollama, openai-compat, anthropic, gemini)
    db/              SQLite schema + store (encrypted columns)
    resume/          PDF/DOCX text extraction + resume parser
    security/        AES-256-GCM vault, OS-keychain master key
    speech/          cloud/self-hosted Whisper client
    logger.ts        redacting logger
  shared/          Pure TypeScript used by both sides: types, prompts, classifier, question detector,
                   language detection, answer-section parser, VAD segmenter, WAV encoder, settings validation
  renderer/        React 19 UI
    core/            controller (state, WebSocket, listening pipeline), API client
    audio/           mic capture (AudioWorklet), Whisper worker, transcribers
    components/      UI kit, live panel, answer cards, status indicators, chrome
    views/           Coding, History, Resume, Models, Settings
tests/             unit/, integration/ (real HTTP+WS backend), e2e/ (real Electron app), fixtures/
scripts/           dev runner, esbuild main bundle, ONNX runtime copy, dist pruning
```

## Tests

```bash
npm run typecheck   # TypeScript, main/server/shared/tests + renderer
npm test            # unit + integration tests (105 tests)
npm run build && xvfb-run -a npm run test:e2e   # real Electron app; on macOS/Windows drop xvfb-run
```

Local Whisper (model download, real transcription), real Ollama and your own cloud keys cannot be automated here, so check those once by hand: start listening with the local engine and speak an English and a Hindi question, press *Test connection* on each provider you use, and confirm the REC indicator turns off after stopping.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| “Cannot connect to Ollama … Is it running?” | Start Ollama (`ollama serve`) and check the endpoint in *AI models* |
| “model … is not installed” | `ollama pull <model>` |
| “rejected the API key (HTTP 401)” | Re-save the key; check the provider/endpoint |
| Microphone blocked | macOS: System Settings → Privacy & Security → Microphone; Windows: Settings → Privacy → Microphone |
| Hindi transcribed poorly | Use the `small` Whisper model or cloud Whisper; set Spoken language to हिन्दी |
| Remote interviewer not heard | The mic hears your speakers. For cleaner capture pick a virtual/loopback input device in *Settings → Microphone* (you install and consent to that device yourself) |
| “Could not download the Whisper model” | Needs internet once; or switch to cloud/self-hosted Whisper |

## License
MIT
