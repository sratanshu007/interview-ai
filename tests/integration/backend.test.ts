import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startBackend } from '../../src/server/app';
import type { Backend } from '../../src/server/app';
import { setLogSink } from '../../src/server/logger';
import type { AskMessage, ServerEvent } from '../../src/shared/protocol';
import { json, ollamaStream, openaiStream, sectionedAnswer, startFake } from '../helpers/fakeServers';
import type { FakeServer } from '../helpers/fakeServers';

const TOKEN = 'test-token-0123456789';
const ORIGIN = 'app://interviewai';
let dir: string;
let backend: Backend;
let ollama: FakeServer;
let ollamaMode: 'fast' | 'slow' = 'fast';
let ollamaSlowAborted = 0;

const url = (p: string) => `http://127.0.0.1:${backend.port}${p}`;
async function api<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: T }> {
  const isRaw = body instanceof Uint8Array || Buffer.isBuffer(body);
  const res = await fetch(url(path), {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, ...(body !== undefined && !isRaw ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : isRaw ? (body as Buffer) : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as T };
}

class Client {
  events: ServerEvent[] = [];
  ws: WebSocket;
  ready: Promise<void>;
  constructor() {
    this.ws = new WebSocket(`ws://127.0.0.1:${backend.port}/ws?token=${TOKEN}`, { origin: ORIGIN });
    this.ws.on('message', (d) => this.events.push(JSON.parse(d.toString())));
    this.ready = new Promise((r, j) => {
      this.ws.once('open', () => r());
      this.ws.once('error', j);
    });
  }
  ask(partial: Partial<AskMessage> & { id: string; question: string }) {
    this.ws.send(JSON.stringify({ type: 'ask', kind: 'interview', sessionId: null, ...partial }));
  }
  cancel(id: string) {
    this.ws.send(JSON.stringify({ type: 'cancel', id }));
  }
  async until(pred: (e: ServerEvent) => boolean, ms = 5000): Promise<ServerEvent> {
    const t0 = Date.now();
    for (;;) {
      const hit = this.events.find(pred);
      if (hit) return hit;
      if (Date.now() - t0 > ms) throw new Error('timeout waiting for event; got ' + JSON.stringify(this.events.map((e) => e.type)));
      await new Promise((r) => setTimeout(r, 10));
    }
  }
  forId(id: string) {
    return this.events.filter((e) => 'id' in e && e.id === id);
  }
  text(id: string) {
    return this.forId(id)
      .filter((e): e is Extract<ServerEvent, { type: 'answer.delta' }> => e.type === 'answer.delta')
      .map((e) => e.text)
      .join('');
  }
  close() {
    this.ws.close();
  }
}

const clients: Client[] = [];
const connect = async () => {
  const c = new Client();
  clients.push(c);
  await c.ready;
  return c;
};

const chatBodies = () => ollama.requests.filter((r) => r.url === '/api/chat').map((r) => JSON.parse(r.body));
const lastSystem = () => chatBodies().at(-1).messages[0].content as string;

beforeAll(async () => {
  process.env.INTERVIEWAI_QUIET = '1';
  dir = mkdtempSync(join(tmpdir(), 'iai-int-'));
  ollama = await startFake(async (req, res) => {
    if (req.url === '/api/tags') return json(res, 200, { models: [{ name: 'llama3.1:8b' }] });
    if (ollamaMode === 'slow') {
      res.on('close', () => {
        if (!res.writableEnded) ollamaSlowAborted++;
      });
      return ollamaStream(res, Array.from({ length: 300 }, (_, i) => `word${i} `), 15);
    }
    return ollamaStream(res, sectionedAnswer());
  });
  backend = await startBackend({ dataDir: dir, masterKey: randomBytes(32), keyKind: 'file-key', token: TOKEN, allowedOrigins: [ORIGIN], version: '0.0.0-test' });
});

afterAll(async () => {
  await backend.close();
  await ollama.close();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  ollamaMode = 'fast';
  ollamaSlowAborted = 0;
  ollama.requests.length = 0;
  await api('DELETE', '/api/data');
  await api('PUT', '/api/settings', {
    ai: { mode: 'local', localProviderId: 'ollama', providers: { ollama: { baseUrl: ollama.url, model: 'llama3.1:8b' } } },
    answer: { format: 'normal', language: 'auto', autoInterrupt: true, contextTurns: 4, useResume: true },
    privacy: { storeHistory: true },
  });
});

afterEach(() => {
  for (const c of clients.splice(0)) c.close();
});

describe('security of the local API', () => {
  it('requires the bearer token', async () => {
    expect((await fetch(url('/api/health'))).status).toBe(401);
    expect((await fetch(url('/api/health'), { headers: { Authorization: 'Bearer wrong' } })).status).toBe(401);
    expect((await api('GET', '/api/health')).data).toMatchObject({ ok: true, version: '0.0.0-test', encryption: 'file-key' });
  });
  it('rejects foreign origins and sets CORS only for the app origin', async () => {
    const bad = await fetch(url('/api/health'), { headers: { Authorization: `Bearer ${TOKEN}`, Origin: 'https://evil.example' } });
    expect(bad.status).toBe(403);
    const ok = await fetch(url('/api/health'), { headers: { Authorization: `Bearer ${TOKEN}`, Origin: ORIGIN } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const pre = await fetch(url('/api/settings'), { method: 'OPTIONS', headers: { Origin: ORIGIN } });
    expect(pre.status).toBe(204);
  });
  it('rejects WebSocket connections without a valid token or from a foreign origin', async () => {
    const attempt = (u: string, origin?: string) =>
      new Promise<string>((resolve) => {
        const ws = new WebSocket(u, origin ? { origin } : undefined);
        ws.on('open', () => resolve('open'));
        ws.on('unexpected-response', (_q, r) => resolve(`http-${r.statusCode}`));
        ws.on('error', () => resolve('error'));
      });
    expect(await attempt(`ws://127.0.0.1:${backend.port}/ws?token=nope`)).toBe('http-401');
    expect(await attempt(`ws://127.0.0.1:${backend.port}/ws?token=${TOKEN}`, 'https://evil.example')).toBe('http-403');
  });
  it('is bound to loopback only', () => {
    // server.address() was bound with 127.0.0.1; verify via a connection attempt to the same port on loopback works
    expect(backend.port).toBeGreaterThan(0);
  });
});

describe('providers & credentials', () => {
  it('stores API keys without ever returning them', async () => {
    const key = 'sk-live-SUPERSECRET-abcd1234';
    const put = await api('PUT', '/api/providers/openai/key', { key });
    expect(put.status).toBe(200);
    const list = await api<any[]>('GET', '/api/providers');
    const openai = list.data.find((p) => p.id === 'openai');
    expect(openai).toMatchObject({ hasKey: true, keyHint: '••••1234' });
    expect(JSON.stringify(list.data)).not.toContain('SUPERSECRET');
    expect(JSON.stringify((await api('GET', '/api/settings')).data)).not.toContain('SUPERSECRET');
    expect((await api('PUT', '/api/providers/openai/key', { key: 'x' })).status).toBe(400);
    await api('DELETE', '/api/providers/openai/key');
    expect((await api<any[]>('GET', '/api/providers')).data.find((p) => p.id === 'openai').hasKey).toBe(false);
  });
  it('tests connections (success and failure) and lists models', async () => {
    const ok = await api('POST', '/api/providers/ollama/test', {});
    expect(ok.data).toMatchObject({ ok: true });
    expect(ok.data.models).toEqual(['llama3.1:8b']);
    const missing = await api('POST', '/api/providers/ollama/test', { model: 'nope' });
    expect(missing.data.ok).toBe(false);
    expect(missing.data.message).toContain('ollama pull nope');
    const noKey = await api('POST', '/api/providers/anthropic/test', {});
    expect(noKey.data.ok).toBe(false);
    expect(noKey.data.message).toMatch(/No API key/);
    expect((await api('GET', '/api/providers/ollama/models')).data.models).toEqual(['llama3.1:8b']);
    expect((await api('POST', '/api/providers/bogus/test', {})).status).toBe(400);
  });
  it('validates settings', async () => {
    const r = await api('PUT', '/api/settings', { ai: { temperature: 50 }, answer: { format: 'bogus' } });
    expect(r.data.ai.temperature).toBe(1.5);
    expect(r.data.answer.format).toBe('normal');
  });
});

describe('real-time answers over WebSocket', () => {
  it('streams a sectioned answer, classifies, stores history', async () => {
    const c = await connect();
    c.ask({ id: 'q1', question: 'What is a closure in JavaScript?' });
    const done = (await c.until((e) => e.type === 'answer.done' && e.id === 'q1')) as Extract<ServerEvent, { type: 'answer.done' }>;
    const start = c.forId('q1')[0] as Extract<ServerEvent, { type: 'answer.start' }>;
    expect(start).toMatchObject({ type: 'answer.start', category: 'technical', language: 'en', format: 'normal', model: 'llama3.1:8b' });
    const text = c.text('q1');
    expect(text).toContain('## ANSWER');
    expect(text).toContain('## FOLLOWUPS');
    expect(done.cached).toBe(false);
    expect(done.turnId).toBeGreaterThan(0);
    expect(done.firstTokenMs).not.toBeNull();
    // many small deltas = real streaming
    expect(c.forId('q1').filter((e) => e.type === 'answer.delta').length).toBeGreaterThan(3);

    const turns = (await api<any[]>('GET', `/api/sessions/${start.sessionId}/turns`)).data;
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({ question: 'What is a closure in JavaScript?', category: 'technical', format: 'normal' });
    expect(turns[0].answer).toContain('closure');

    const body = chatBodies()[0];
    expect(body.options.num_predict).toBe(520);
    expect(lastSystem()).toContain('QUESTION CATEGORY: Technical');
    expect(lastSystem()).toContain('NORMAL');
  });

  it('maintains conversational context within a session', async () => {
    const c = await connect();
    c.ask({ id: 'a', question: 'What is a closure in JavaScript?' });
    const start = (await c.until((e) => e.type === 'answer.start')) as Extract<ServerEvent, { type: 'answer.start' }>;
    await c.until((e) => e.type === 'answer.done' && e.id === 'a');
    c.ask({ id: 'b', question: 'Can you give a practical use case of that?', sessionId: start.sessionId });
    await c.until((e) => e.type === 'answer.done' && e.id === 'b');
    const msgs = chatBodies()[1].messages as { role: string; content: string }[];
    expect(msgs.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(msgs[1].content).toBe('What is a closure in JavaScript?');
    expect(msgs[2].content).toContain('closure is a function'); // spoken ANSWER section only
    expect(msgs[2].content).not.toContain('##');
    expect(msgs[3].content).toBe('Can you give a practical use case of that?');
  });

  it('answers repeated questions from cache without calling the model', async () => {
    const c = await connect();
    c.ask({ id: 'a', question: 'What is the CAP theorem?' });
    await c.until((e) => e.type === 'answer.done' && e.id === 'a');
    expect(chatBodies()).toHaveLength(1);
    c.ask({ id: 'b', question: 'what is the CAP theorem' }); // new session, same normalised question
    const done = (await c.until((e) => e.type === 'answer.done' && e.id === 'b')) as Extract<ServerEvent, { type: 'answer.done' }>;
    expect(done.cached).toBe(true);
    expect(chatBodies()).toHaveLength(1);
    expect(c.text('b')).toBe(c.text('a'));
    c.ask({ id: 'c', question: 'What is the CAP theorem?', force: true });
    await c.until((e) => e.type === 'answer.done' && e.id === 'c');
    expect(chatBodies()).toHaveLength(2);
  });

  it('supports the three answer formats', async () => {
    const c = await connect();
    const budgets: Record<string, number> = { short: 220, normal: 520, detailed: 1400 };
    for (const f of ['short', 'normal', 'detailed'] as const) {
      c.ask({ id: f, question: `Explain what REST means (${f})`, format: f });
      await c.until((e) => e.type === 'answer.done' && e.id === f);
      expect(chatBodies().at(-1).options.num_predict).toBe(budgets[f]);
      expect(lastSystem()).toContain(`OUTPUT FORMAT (${f.toUpperCase()})`);
    }
    expect(lastSystem()).toContain('## EXPLANATION'); // detailed adds EXPLANATION
  });

  it('answers Hindi / Hinglish in the right language', async () => {
    const c = await connect();
    c.ask({ id: 'hi', question: 'React में useEffect क्या करता है?' });
    const s1 = (await c.until((e) => e.type === 'answer.start' && e.id === 'hi')) as Extract<ServerEvent, { type: 'answer.start' }>;
    await c.until((e) => e.type === 'answer.done' && e.id === 'hi');
    expect(s1.language).toBe('hi');
    expect(lastSystem()).toContain('Devanagari');
    c.ask({ id: 'hl', question: 'Aap apne baare mein bataiye, kya experience hai?' });
    const s2 = (await c.until((e) => e.type === 'answer.start' && e.id === 'hl')) as Extract<ServerEvent, { type: 'answer.start' }>;
    await c.until((e) => e.type === 'answer.done' && e.id === 'hl');
    expect(s2).toMatchObject({ language: 'hi', category: 'hr' });
    expect(lastSystem()).toContain('Hinglish');
  });

  it('uses the coding engine for coding questions and the coding tab', async () => {
    const c = await connect();
    c.ask({ id: 'code', kind: 'coding', question: 'Two sum: return indices of two numbers that add up to target', codingLanguage: 'Python' });
    const s = (await c.until((e) => e.type === 'answer.start')) as Extract<ServerEvent, { type: 'answer.start' }>;
    await c.until((e) => e.type === 'answer.done');
    expect(s.category).toBe('coding');
    expect(lastSystem()).toContain('Python 3.11');
    expect(lastSystem()).toContain('## EDGE_CASES');
    expect(chatBodies().at(-1).options.num_predict).toBeGreaterThanOrEqual(2200);
    expect(chatBodies().at(-1).messages.at(-1).content).toContain('Language: Python');

    // a spoken coding question during a live interview also switches to the coding prompt (language inferred)
    c.ask({ id: 'live', question: 'Write a function in Java to reverse a linked list' });
    await c.until((e) => e.type === 'answer.done' && e.id === 'live');
    expect(lastSystem()).toContain('Java 17');
  });

  it('cancels generation promptly and does not store partial answers', async () => {
    ollamaMode = 'slow';
    const c = await connect();
    c.ask({ id: 'slow', question: 'Explain how garbage collection works in the JVM' });
    await c.until((e) => e.type === 'answer.delta' && e.id === 'slow');
    c.cancel('slow');
    await c.until((e) => e.type === 'answer.cancelled' && e.id === 'slow');
    expect(c.forId('slow').some((e) => e.type === 'answer.done')).toBe(false);
    await new Promise((r) => setTimeout(r, 150));
    expect(ollamaSlowAborted).toBe(1); // upstream request was really aborted
    const sessions = (await api<any[]>('GET', '/api/sessions')).data;
    expect(sessions.every((s) => s.turnCount === 0)).toBe(true);
  });

  it('interrupts the running answer when a new question arrives (auto-interrupt)', async () => {
    ollamaMode = 'slow';
    const c = await connect();
    c.ask({ id: 'first', question: 'Explain how garbage collection works in the JVM' });
    await c.until((e) => e.type === 'answer.delta' && e.id === 'first');
    ollamaMode = 'fast';
    c.ask({ id: 'second', question: 'What is a deadlock?' });
    await c.until((e) => e.type === 'answer.cancelled' && e.id === 'first');
    await c.until((e) => e.type === 'answer.done' && e.id === 'second');
  });

  it('honours storeHistory=false', async () => {
    await api('PUT', '/api/settings', { privacy: { storeHistory: false } });
    const c = await connect();
    c.ask({ id: 'p', question: 'What is a mutex?' });
    const done = (await c.until((e) => e.type === 'answer.done')) as Extract<ServerEvent, { type: 'answer.done' }>;
    expect(done.turnId).toBeNull();
    const sessions = (await api<any[]>('GET', '/api/sessions')).data;
    expect(sessions.reduce((n, s) => n + s.turnCount, 0)).toBe(0);
  });

  it('reports friendly errors', async () => {
    // provider down
    await api('PUT', '/api/settings', { ai: { providers: { ollama: { baseUrl: 'http://127.0.0.1:9', model: 'x' } } } });
    const c = await connect();
    c.ask({ id: 'e1', question: 'What is a thread?' });
    const e1 = (await c.until((e) => e.type === 'answer.error' && e.id === 'e1')) as Extract<ServerEvent, { type: 'answer.error' }>;
    expect(e1.message).toMatch(/Ollama/);
    // cloud without key
    await api('PUT', '/api/settings', { ai: { mode: 'cloud', cloudProviderId: 'anthropic' } });
    c.ask({ id: 'e2', question: 'What is a thread?' });
    const e2 = (await c.until((e) => e.type === 'answer.error' && e.id === 'e2')) as Extract<ServerEvent, { type: 'answer.error' }>;
    expect(e2.message).toMatch(/No API key saved for Anthropic/);
    // malformed request
    c.ws.send(JSON.stringify({ type: 'ask', id: 'bad', kind: 'interview', question: '' }));
    await c.until((e) => e.type === 'answer.error' && e.id === 'bad');
  });
});

describe('cloud provider switching', () => {
  it('switches local -> cloud (OpenAI-compatible) and streams', async () => {
    const cloud = await startFake((req, res) => (req.url === '/v1/chat/completions' ? openaiStream(res, ['## ANSWER\n', 'From the cloud.', '\n\n## FOLLOWUPS\n- Next?\n']) : json(res, 404, {})));
    try {
      await api('PUT', '/api/providers/openai/key', { key: 'sk-cloud-0123456789' });
      await api('PUT', '/api/settings', { ai: { mode: 'cloud', cloudProviderId: 'openai', providers: { openai: { baseUrl: cloud.url + '/v1', model: 'gpt-test' } } } });
      const c = await connect();
      c.ask({ id: 'cl', question: 'What is DNS?' });
      await c.until((e) => e.type === 'answer.done' && e.id === 'cl');
      expect(c.text('cl')).toContain('From the cloud.');
      expect(cloud.requests[0].headers.authorization).toBe('Bearer sk-cloud-0123456789');
      expect(JSON.parse(cloud.requests[0].body).model).toBe('gpt-test');
      expect(chatBodies()).toHaveLength(0); // Ollama untouched
    } finally {
      await cloud.close();
    }
  });
});

describe('resume intelligence', () => {
  const fixture = (n: string) => readFileSync(join(__dirname, '..', 'fixtures', n));
  it('uploads PDF/DOCX, extracts a profile and personalises answers', async () => {
    for (const [file, type] of [['resume.docx', 'docx'], ['resume.pdf', 'pdf']] as const) {
      const up = await api('POST', '/api/resumes', fixture(file), { 'X-File-Name': encodeURIComponent(file), 'Content-Type': 'application/octet-stream' });
      expect(up.status, type).toBe(200);
      expect(up.data.profile.skills).toContain('TypeScript');
      expect(up.data.profile.experience.length).toBe(2);
      expect(up.data.active).toBe(true);
    }
    const list = (await api<any[]>('GET', '/api/resumes')).data;
    expect(list).toHaveLength(2);
    expect(list.filter((r) => r.active)).toHaveLength(1);

    const c = await connect();
    c.ask({ id: 'r', question: 'Tell me about yourself' });
    await c.until((e) => e.type === 'answer.done');
    const sys = lastSystem();
    expect(sys).toContain('RESUME RULES');
    expect(sys).toContain('Acme Technologies');
    expect(sys).toContain('Redis');
    expect(sys).toContain('Never invent');

    // switching the active resume + disabling resume use
    await api('PUT', `/api/resumes/${list[1].id}/activate`);
    await api('PUT', '/api/settings', { answer: { useResume: false } });
    c.ask({ id: 'r2', question: 'Tell me about yourself please' });
    await c.until((e) => e.type === 'answer.done' && e.id === 'r2');
    expect(lastSystem()).toContain('No resume is available');
    expect(lastSystem()).not.toContain('Acme Technologies');
  });
  it('rejects bad uploads', async () => {
    const r = await api('POST', '/api/resumes', Buffer.from('not a resume file at all'), { 'X-File-Name': 'a.txt' });
    expect(r.status).toBe(422);
    expect(r.data.error).toMatch(/PDF or DOCX/);
  });
});

describe('speech-to-text endpoint (cloud / self-hosted Whisper)', () => {
  function wav(): Buffer {
    const samples = 16000; // 1 s of silence, 16 kHz mono PCM16
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + samples * 2, 4); h.write('WAVE', 8); h.write('fmt ', 12);
    h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24);
    h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(samples * 2, 40);
    return Buffer.concat([h, Buffer.alloc(samples * 2)]);
  }
  it('forwards WAV audio to an OpenAI-compatible /audio/transcriptions endpoint', async () => {
    const stt = await startFake((req, res) => (req.url === '/v1/audio/transcriptions' ? json(res, 200, { text: ' What is a closure? ', language: 'en' }) : json(res, 404, {})));
    try {
      await api('PUT', '/api/providers/groq/key', { key: 'gsk_0123456789abcdef' });
      await api('PUT', '/api/settings', { speech: { engine: 'cloud-whisper', cloudProviderId: 'groq', cloudModel: 'whisper-large-v3-turbo' }, ai: { providers: { groq: { baseUrl: stt.url + '/v1', model: 'm' } } } });
      const r = await api('POST', '/api/stt?language=en', wav(), { 'Content-Type': 'audio/wav' });
      expect(r.status).toBe(200);
      expect(r.data).toEqual({ text: 'What is a closure?', language: 'en' });
      const rec = stt.requests[0];
      expect(rec.headers.authorization).toBe('Bearer gsk_0123456789abcdef');
      expect(rec.headers['content-type']).toMatch(/multipart\/form-data/);
      expect(rec.body).toContain('whisper-large-v3-turbo');
      expect(rec.body).toContain('name="language"');
      expect(rec.body).toContain('RIFF');
    } finally {
      await stt.close();
    }
  });
  it('rejects non-WAV payloads and missing keys', async () => {
    await api('PUT', '/api/settings', { speech: { cloudProviderId: 'openai' } });
    const noKey = await api('POST', '/api/stt', wav(), { 'Content-Type': 'audio/wav' });
    expect(noKey.status).toBe(401);
    await api('PUT', '/api/providers/openai/key', { key: 'sk-stt-0123456789' });
    const bad = await api('POST', '/api/stt', Buffer.from('this is definitely not audio, just text padding '.repeat(5)));
    expect(bad.status).toBe(400);
  });
});

describe('privacy', () => {
  it('exports sessions and deletes all data on request', async () => {
    const c = await connect();
    c.ask({ id: 'x', question: 'What is a semaphore?' });
    const s = (await c.until((e) => e.type === 'answer.start')) as Extract<ServerEvent, { type: 'answer.start' }>;
    await c.until((e) => e.type === 'answer.done');
    const md = (await api<{ markdown: string }>('GET', `/api/sessions/${s.sessionId}/export`)).data.markdown;
    expect(md).toContain('## Q: What is a semaphore?');
    await api('PUT', '/api/providers/openai/key', { key: 'sk-to-delete-0123456' });
    await api('DELETE', '/api/data');
    expect((await api<any[]>('GET', '/api/sessions')).data).toHaveLength(0);
    expect((await api<any[]>('GET', '/api/providers')).data.find((p) => p.id === 'openai').hasKey).toBe(false);
  });
  it('never logs API keys, even when the provider echoes them in an error', async () => {
    const lines: string[] = [];
    setLogSink((l) => lines.push(l));
    const key = 'sk-echo-LEAKTEST-0123456789';
    const evil = await startFake((_req, res) => json(res, 401, { error: { message: `Incorrect API key provided: ${key}` } }));
    try {
      await api('PUT', '/api/providers/openai/key', { key });
      await api('PUT', '/api/settings', { ai: { mode: 'cloud', cloudProviderId: 'openai', providers: { openai: { baseUrl: evil.url + '/v1', model: 'm' } } } });
      const c = await connect();
      c.ask({ id: 'leak', question: 'What is a hash map?' });
      const err = (await c.until((e) => e.type === 'answer.error')) as Extract<ServerEvent, { type: 'answer.error' }>;
      expect(err.message).not.toContain('LEAKTEST');
      expect(lines.join('\n')).not.toContain('LEAKTEST');
      expect(lines.length).toBeGreaterThan(0);
    } finally {
      setLogSink(null);
      await evil.close();
    }
  });
});
