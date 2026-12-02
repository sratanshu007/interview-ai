// End-to-end smoke test: launches the real packaged-style Electron app (app:// origin, CSP, sandbox)
// against fake Ollama / STT servers and a fake microphone. Run: npm run build && npm run test:e2e
// Linux needs a display: xvfb-run -a npm run test:e2e
const { _electron } = require('playwright-core');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PROJECT = path.resolve(__dirname, '../..');
const OUT = process.env.E2E_SHOTS || path.join(os.tmpdir(), 'interviewai-e2e-shots');
fs.mkdirSync(OUT, { recursive: true });

// ---- fake audio: 1s silence, 2.2s "speech" (modulated tone), 2.5s silence, 16 kHz mono
function makeWav(file) {
  const sr = 16000;
  const n = Math.round(sr * 5.7);
  const pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let a = 0.0005 * (Math.random() * 2 - 1);
    if (t > 1.0 && t < 3.2) a = 0.25 * Math.sin(2 * Math.PI * 180 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * t));
    pcm.writeInt16LE(Math.round(a * 32767), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, pcm]));
}

const ANSWER = [
  '## ANSWER\n', 'A closure is a function that remembers the variables from the place where it was created, even after that outer function has finished.',
  '\n\n## EXAMPLE\n', 'A counter factory returns an inner function that keeps incrementing its private count.',
  '\n\n## TECHNICAL\n', '```js\nconst makeCounter = () => { let n = 0; return () => ++n; };\n```',
  '\n\n## FOLLOWUPS\n', '- How can closures cause memory leaks?\n', '- What is the difference between closures and classes?\n',
];
const CODING = [
  '## PROBLEM\nFind two indices whose values sum to a target.\n\n## ALGORITHM\n1. Scan once with a hash map.\n2. Look up target - x.\n\n## CODE\n```python\ndef two_sum(nums, target):\n    seen = {}\n    for i, x in enumerate(nums):\n        if target - x in seen:\n            return [seen[target - x], i]\n        seen[x] = i\n```\n\n## TIME\nO(n)\n\n## SPACE\nO(n)\n\n## EDGE_CASES\n- Empty array\n\n## ALTERNATIVES\n- Brute force O(n^2)\n\n## FOLLOWUPS\n- What if the array is sorted?\n',
];

let sttCalls = 0;
const chatLog = [];
const fake = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    const body = Buffer.concat(chunks).toString('utf8');
    if (req.url === '/api/tags') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ models: [{ name: 'llama3.1:8b' }] })); }
    if (req.url === '/v1/audio/transcriptions') {
      sttCalls++;
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ text: sttCalls === 1 ? 'What is a closure in JavaScript?' : '' }));
    }
    if (req.url === '/api/chat') {
      const j = JSON.parse(body);
      chatLog.push(j);
      const isCoding = j.messages[0].content.includes('coding interview problem');
      const parts = isCoding ? CODING : ANSWER;
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      for (const p of parts) { res.write(JSON.stringify({ message: { content: p }, done: false }) + '\n'); await new Promise((r) => setTimeout(r, 40)); }
      return res.end(JSON.stringify({ message: { content: '' }, done: true }) + '\n');
    }
    res.writeHead(404); res.end('{}');
  });
});

const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); };

(async () => {
  makeWav(path.join(os.tmpdir(), 'speech.wav'));
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${fake.address().port}`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'iai-ud-'));

  const app = await _electron.launch({
    // E2E_EXE=release/linux-unpacked/interviewai tests the packaged build instead of the source tree.
    executablePath: process.env.E2E_EXE ? path.resolve(PROJECT, process.env.E2E_EXE) : path.join(PROJECT, 'node_modules/electron/dist/electron'),
    args: [
      ...(process.env.E2E_EXE ? [] : [PROJECT]), '--no-sandbox', '--disable-gpu', `--user-data-dir=${userData}`,
      '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-audio-capture=${path.join(os.tmpdir(), 'speech.wav')}%noloop`,
    ],
    env: { ...process.env, INTERVIEWAI_QUIET: '1' },
  });
  const consoleMsgs = [];
  const win = await app.firstWindow();
  win.on('console', (m) => consoleMsgs.push(`[${m.type()}] ${m.text()}`));
  win.on('pageerror', (e) => consoleMsgs.push(`[pageerror] ${e.message}`));

  await win.waitForSelector('text=Start listening', { timeout: 20000 });
  check('app boots and renders compact panel from app:// origin', (await win.evaluate(() => location.origin)) === 'app://interviewai');
  check('contextIsolation: no node globals in page', await win.evaluate(() => typeof require === 'undefined' && typeof process === 'undefined' && typeof window.desktop === 'object'));

  // Configure the backend through the page (same path the UI uses).
  await win.evaluate(async ({ base }) => {
    const b = await window.desktop.boot();
    const r = await fetch(`http://127.0.0.1:${b.port}/api/settings`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${b.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ai: { mode: 'local', localProviderId: 'ollama', providers: { ollama: { baseUrl: base, model: 'llama3.1:8b' }, groq: { baseUrl: base + '/v1', model: 'm' } } },
        speech: { engine: 'cloud-whisper', cloudProviderId: 'groq', cloudModel: 'whisper-large-v3-turbo', silenceMs: 700, language: 'en' },
      }),
    });
    await fetch(`http://127.0.0.1:${b.port}/api/providers/groq/key`, { method: 'PUT', headers: { Authorization: `Bearer ${b.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'gsk_smoketest0123456789' }) });
    return r.status;
  }, { base });
  await win.reload();
  await win.waitForSelector('text=Start listening');

  // ---- typed question -> streamed answer
  await win.fill('#ask-input', 'Explain the event loop in JavaScript');
  await win.press('#ask-input', 'Enter');
  await win.waitForSelector('text=Likely follow-up questions', { timeout: 15000 });
  check('typed question streams a sectioned answer with follow-ups', true);
  check('answer classified as Technical', (await win.locator('article').first().innerText()).includes('Technical'));
  await win.screenshot({ path: `${OUT}/01-compact-answer.png` });

  // ---- follow-up chip asks a new question
  await win.locator('button', { hasText: 'How can closures cause memory leaks?' }).first().click();
  await win.waitForFunction(() => document.querySelectorAll('article').length >= 2, null, { timeout: 15000 });
  check('clicking a follow-up suggestion asks it (context kept)', chatLog.length >= 2 && chatLog.at(-1).messages.length >= 4, `messages sent: ${chatLog.at(-1)?.messages.length}`);

  // ---- voice pipeline with fake microphone
  await win.click('text=Start listening');
  await win.waitForSelector('text=Allow microphone access?');
  await win.screenshot({ path: `${OUT}/02-consent.png` });
  await win.click('text=Allow & start');
  await win.waitForSelector('text=REC', { timeout: 15000 });
  check('REC indicator visible while mic is open', true);
  await win.waitForSelector('text=What is a closure in JavaScript?', { timeout: 20000 });
  check('mic -> VAD -> WAV -> cloud STT -> transcript line', sttCalls >= 1, `stt calls: ${sttCalls}`);
  await win.waitForFunction(() => [...document.querySelectorAll('article')].some((a) => a.getAttribute('aria-label')?.includes('What is a closure in JavaScript?')), null, { timeout: 20000 });
  check('detected spoken question is auto-answered', true);
  await win.screenshot({ path: `${OUT}/03-voice-answer.png` });
  await win.click('text=Stop listening');
  await win.waitForFunction(() => !document.body.innerText.includes('REC'));
  check('REC indicator disappears after stopping', true);

  // ---- expand to dashboard
  await win.click('button[aria-label="Open full dashboard"]');
  await win.waitForSelector('nav[aria-label="Main"]');
  const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  check('window expanded to dashboard size', size.width >= 1000, `${size.width}x${size.height}`);
  await win.waitForTimeout(400);
  await win.screenshot({ path: `${OUT}/04-dashboard-live.png` });

  // ---- coding view
  await win.click('nav >> text=Coding');
  await win.fill('#coding-problem', 'Two sum: return indices of two numbers adding to target');
  await win.selectOption('#coding-lang', 'Python');
  await win.click('button:has-text("Solve")');
  await win.waitForSelector('text=Time complexity', { timeout: 15000 });
  check('coding engine shows code, complexity, edge cases, alternatives', /alternative approaches/i.test(await win.innerText('main')) && (await win.innerText('main')).includes('def two_sum'));
  await win.waitForTimeout(300);
  await win.screenshot({ path: `${OUT}/05-coding.png` });

  // ---- resume upload through the real file input
  await win.click('nav >> text=Resume');
  await win.setInputFiles('#resume-file', path.join(PROJECT, 'tests/fixtures/resume.pdf'));
  await win.waitForSelector('text=Priya Sharma', { timeout: 15000 });
  const resumeText = await win.innerText('main');
  check('resume PDF uploaded and parsed (skills, projects, education)', ['TypeScript', 'InterviewPrep', 'IIT Kanpur', 'Smart India Hackathon'].every((s) => resumeText.includes(s)));
  await win.screenshot({ path: `${OUT}/06-resume.png` });

  // ---- models view: test connection
  await win.click('nav >> text=AI models');
  await win.click('button:has-text("Test connection")');
  await win.waitForSelector('text=responded in', { timeout: 15000 });
  check('model connection test succeeds against Ollama endpoint', true);
  await win.click('button:has-text("Cloud")');
  await win.waitForSelector('input[type="password"]');
  check('local/cloud switch shows cloud providers with key fields', (await win.locator('input[type="password"]').count()) >= 5);
  await win.screenshot({ path: `${OUT}/07-models-cloud.png` });
  await win.click('button:has-text("Local (private)")');

  // ---- history
  await win.click('nav >> text=History');
  await win.waitForSelector('ul[aria-label="Sessions"]', { timeout: 10000 });
  await win.click('ul[aria-label="Sessions"] >> text=Interview ·');
  await win.waitForSelector('main article >> text=closure', { timeout: 10000 }).catch(() => {});
  check('history lists saved questions', (await win.innerText('main')).toLowerCase().includes('closure'));
  await win.screenshot({ path: `${OUT}/08-history.png` });

  // ---- settings
  await win.click('nav >> text=Settings');
  await win.waitForSelector('text=Speech recognition (Whisper)');
  await win.screenshot({ path: `${OUT}/09-settings.png` });
  check('settings show OS-keychain or key-file encryption status', /keychain|key file/.test(await win.innerText('main')));

  // ---- light theme + a11y basics
  await win.click('button[aria-label="Switch to light theme"]');
  await win.click('nav >> text=Live interview');
  await win.waitForTimeout(300);
  await win.screenshot({ path: `${OUT}/10-light.png` });
  const unlabeled = await win.evaluate(() => [...document.querySelectorAll('button')].filter((b) => !(b.innerText || '').trim() && !b.getAttribute('aria-label') && !b.title).length);
  check('every icon-only button has an accessible name', unlabeled === 0, `${unlabeled} unlabeled`);

  // ---- security: API key is not in renderer-visible data, CSP present
  const csp = await win.evaluate(async () => (await fetch(location.href)).headers.get('content-security-policy'));
  check('CSP header set on app document', !!csp && csp.includes("default-src 'self'"));
  const leaked = await win.evaluate(async () => { const b = await window.desktop.boot(); const r = await fetch(`http://127.0.0.1:${b.port}/api/providers`, { headers: { Authorization: `Bearer ${b.token}` } }); return (await r.text()).includes('smoketest0123456789'); });
  check('API key never returned to the renderer', leaked === false);
  const evil = await win.evaluate(async () => { const b = await window.desktop.boot(); try { const r = await fetch(`http://127.0.0.1:${b.port}/api/health`); return r.status; } catch (e) { return 'blocked'; } });
  check('API rejects requests without the token', evil === 401, String(evil));
  const protect = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisibleOnAllWorkspaces !== undefined);
  void protect;

  // ---- local Whisper: runtime assets are served correctly and a failed model download is reported cleanly
  const wasm = await win.evaluate(async () => { const r = await fetch('/ort/ort-wasm-simd-threaded.jsep.wasm', { method: 'HEAD' }); return [r.status, r.headers.get('content-type')]; });
  check('onnxruntime WASM served offline from the app with application/wasm', wasm[0] === 200 && wasm[1] === 'application/wasm', JSON.stringify(wasm));
  await win.evaluate(async () => {
    const b = await window.desktop.boot();
    await fetch(`http://127.0.0.1:${b.port}/api/settings`, { method: 'PUT', headers: { Authorization: `Bearer ${b.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ speech: { engine: 'local-whisper' } }) });
  });
  await win.reload();
  await win.waitForSelector('text=Start listening');
  await win.click('button[aria-label="Back to compact panel"]').catch(() => {});
  await win.click('text=Start listening');
  const failure = await win.waitForSelector('[role="alert"]', { timeout: 60000 }).then((el) => el.innerText()).catch(() => '');
  console.log('      local-whisper start result:', JSON.stringify(failure.slice(0, 200)));
  const stillRec = (await win.innerText('body')).includes('REC');
  check('local Whisper start either works or fails with a clear message (mic stays off on failure)', failure === '' ? stillRec : !stillRec && /Whisper|model|download|internet/i.test(failure));

  const bad = consoleMsgs.filter((m) => /error|refused|violat|csp/i.test(m) && !/favicon|DevTools|401/i.test(m));
  check('no console errors / CSP violations', bad.length === 0, bad.slice(0, 3).join(' | '));
  if (bad.length) console.log(consoleMsgs.join('\n'));

  await app.close();
  fake.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} smoke checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('SMOKE CRASH', e); process.exit(2); });
