# Security & privacy model

## What the app does and does not do

* Records only after the user presses **Start listening** and accepts the consent dialog; **REC** + red dot stay visible (also in the window title) while the mic is open; stopping releases the OS microphone.
* Audio exists only in memory: it is segmented, transcribed and discarded. Nothing is written to disk.
* Local Whisper keeps audio on the device. The optional cloud Whisper engine uploads speech clips to the provider you chose; the consent dialog states which engine is active.
* The window is **not** hidden from screen capture, the app does not hook, inject into, or detect other applications, and it has no stealth mode. Screen/window capture is denied by the session (`setDisplayMediaRequestHandler`).

## Threat model & controls

| Risk | Control |
| --- | --- |
| Other local processes/websites calling the backend | loopback only, random port, 256-bit per-launch bearer token (constant-time compare), strict `Origin` allow-list for HTTP and WebSocket |
| XSS / remote code in the renderer | sandbox + contextIsolation, no node integration, `app://` origin with CSP (`default-src 'self'`, no inline scripts, `connect-src` limited to loopback + Hugging Face for the model download), navigation and `window.open` blocked, external links https-only |
| Over-broad permissions | permission handlers grant only audio `media` and clipboard writes to the app origin |
| IPC abuse | every handler checks the sender frame URL; inputs validated; save dialog limits size/name |
| Key leakage | keys stored AES-256-GCM encrypted; UI receives only `hasKey` + last 4; logger redacts registered keys, `sk-…`, `AIza…`, `gsk_…`, bearer tokens, `?key=` params; Gemini key sent in a header; provider error bodies are scrubbed; tests assert keys never reach responses or logs |
| Data at rest | questions, answers and resume data encrypted; master key protected by the OS keychain when available; “Delete all my data” and per-session/turn delete |
| Prompt injection via resume | resume text is delimited and declared as data in the system prompt; the model has no tools |
| Malformed input | strict validation on every route and WebSocket message; size limits; file type sniffing (magic bytes) for resumes and WAV audio |

## Known limitations

* Without an OS keychain (headless Linux) the master key is a `0600` file: it protects against other users, not against malware running as you.
* If you choose a cloud model, question text and resume context are sent to that provider; use Local mode for full privacy.
* Packaged builds are unsigned unless you add certificates (see README).
