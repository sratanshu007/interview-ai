import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { isProviderId } from '../shared/providers';
import type { AskMessage, ClientMessage, ServerEvent } from '../shared/protocol';
import { ALL_CATEGORIES, CODING_LANGUAGES } from '../shared/types';
import type { HealthInfo, ProviderId, SessionRecord } from '../shared/types';
import { AnswerEngine } from './ai/answerEngine';
import { ModelManager } from './ai/modelManager';
import { Store } from './db/store';
import { log, registerSecret } from './logger';
import { extractResumeText, MAX_RESUME_BYTES } from './resume/extract';
import { parseResumeText } from './resume/parser';
import { Vault } from './security/vault';
import type { KeyKind } from './security/vault';
import { transcribeCloud } from './speech/stt';
import { ProviderError } from './ai/providers/types';

export interface BackendOptions {
  dataDir: string;
  masterKey: Buffer;
  keyKind: KeyKind;
  /** Per-launch random secret the renderer must present on every request. */
  token: string;
  /** Exact origins allowed to call the API (e.g. app://interviewai). */
  allowedOrigins: string[];
  version: string;
  port?: number;
  dbPath?: string;
}

export interface Backend {
  port: number;
  store: Store;
  engine: AnswerEngine;
  close(): Promise<void>;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: string[];
  json<T = unknown>(): Promise<T>;
  raw(max: number): Promise<Buffer>;
}

type Handler = (ctx: Ctx) => Promise<unknown> | unknown;
interface Route {
  method: string;
  re: RegExp;
  handler: Handler;
}

function safeEqual(a: string, b: string): boolean {
  const A = Buffer.from(a);
  const B = Buffer.from(b);
  return A.length === B.length && timingSafeEqual(A, B);
}

async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > max) throw new HttpError(413, 'Request body too large');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    const b = c as Buffer;
    size += b.length;
    if (size > max) throw new HttpError(413, 'Request body too large');
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}

function numParam(s: string): number {
  const n = Number(s);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Invalid id');
  return n;
}

function providerParam(s: string): ProviderId {
  if (!isProviderId(s)) throw new HttpError(400, 'Unknown provider');
  return s;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function validateAsk(raw: unknown): AskMessage | null {
  if (!isObj(raw) || raw.type !== 'ask') return null;
  if (typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > 64) return null;
  if (raw.kind !== 'interview' && raw.kind !== 'coding') return null;
  if (typeof raw.question !== 'string' || raw.question.trim().length === 0 || raw.question.length > 8000) return null;
  const msg: AskMessage = {
    type: 'ask',
    id: raw.id,
    kind: raw.kind,
    question: raw.question,
    sessionId: typeof raw.sessionId === 'number' && Number.isInteger(raw.sessionId) ? raw.sessionId : null,
  };
  if (raw.format === 'short' || raw.format === 'normal' || raw.format === 'detailed') msg.format = raw.format;
  if (typeof raw.codingLanguage === 'string' && (CODING_LANGUAGES as readonly string[]).includes(raw.codingLanguage))
    msg.codingLanguage = raw.codingLanguage as AskMessage['codingLanguage'];
  if (typeof raw.category === 'string' && (ALL_CATEGORIES as string[]).includes(raw.category)) msg.category = raw.category as AskMessage['category'];
  if (raw.force === true) msg.force = true;
  return msg;
}

export async function startBackend(opts: BackendOptions): Promise<Backend> {
  const vault = new Vault(opts.masterKey);
  const store = new Store(opts.dbPath ?? join(opts.dataDir, 'interviewai.db'), vault);
  store.primeSecretRedaction();
  registerSecret(opts.token);
  const models = new ModelManager(store);
  const engine = new AnswerEngine(store, models);

  // ------------------------------------------------------------------ routes
  const routes: Route[] = [];
  const route = (method: string, path: string, handler: Handler) => {
    const re = new RegExp('^' + path.replace(/:[a-z]+/gi, '([^/]+)') + '$');
    routes.push({ method, re, handler });
  };

  route('GET', '/api/health', (): HealthInfo => ({ ok: true, version: opts.version, dbPath: store.dbPath, encryption: opts.keyKind }));

  // settings
  route('GET', '/api/settings', () => store.getSettings());
  route('PUT', '/api/settings', async (c) => store.updateSettings(await c.json()));

  // providers / models
  route('GET', '/api/providers', () => models.statuses());
  route('PUT', '/api/providers/:id/key', async (c) => {
    const id = providerParam(c.params[0]);
    const body = await c.json<{ key?: unknown }>();
    if (typeof body.key !== 'string' || body.key.trim().length < 8 || body.key.length > 500) throw new HttpError(400, 'API key looks invalid');
    store.setCredential(id, body.key);
    return models.statuses().find((s) => s.id === id);
  });
  route('DELETE', '/api/providers/:id/key', (c) => {
    const id = providerParam(c.params[0]);
    store.deleteCredential(id);
    return models.statuses().find((s) => s.id === id);
  });
  route('POST', '/api/providers/:id/test', async (c) => {
    const id = providerParam(c.params[0]);
    const body = (await c.json<Record<string, unknown>>().catch(() => ({}))) as { baseUrl?: unknown; model?: unknown };
    const override: { baseUrl?: string; model?: string } = {};
    if (typeof body.baseUrl === 'string' && /^https?:\/\//.test(body.baseUrl)) override.baseUrl = body.baseUrl.replace(/\/+$/, '');
    if (typeof body.model === 'string' && body.model.trim()) override.model = body.model.trim();
    return models.test(id, override);
  });
  route('GET', '/api/providers/:id/models', async (c) => {
    const id = providerParam(c.params[0]);
    try {
      return { models: await models.listModels(id) };
    } catch (e) {
      throw new HttpError(502, e instanceof Error ? e.message : 'Could not list models');
    }
  });

  // sessions & turns
  route('GET', '/api/sessions', () => store.listSessions());
  route('POST', '/api/sessions', async (c) => {
    const body = (await c.json<Record<string, unknown>>().catch(() => ({}))) as { title?: unknown; mode?: unknown };
    const mode = body.mode === 'mock' || body.mode === 'coding' ? body.mode : 'live';
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 120) : `${mode === 'mock' ? 'Mock' : 'Interview'} · ${new Date().toLocaleString()}`;
    return store.createSession(title, mode as SessionRecord['mode']);
  });
  route('PATCH', '/api/sessions/:id', async (c) => {
    const id = numParam(c.params[0]);
    const body = await c.json<{ title?: unknown }>();
    if (typeof body.title !== 'string' || !body.title.trim()) throw new HttpError(400, 'Title required');
    store.renameSession(id, body.title.trim());
    return store.getSession(id);
  });
  route('POST', '/api/sessions/:id/end', (c) => {
    const id = numParam(c.params[0]);
    store.endSession(id);
    engine.clearContext(id);
    return store.getSession(id);
  });
  route('DELETE', '/api/sessions/:id', (c) => {
    const id = numParam(c.params[0]);
    store.deleteSession(id);
    engine.clearContext(id);
    return { ok: true };
  });
  route('GET', '/api/sessions/:id/turns', (c) => store.listTurns(numParam(c.params[0])));
  route('GET', '/api/sessions/:id/export', (c) => {
    const md = store.exportSessionMarkdown(numParam(c.params[0]));
    if (md === null) throw new HttpError(404, 'Session not found');
    return { markdown: md };
  });
  route('DELETE', '/api/turns/:id', (c) => {
    store.deleteTurn(numParam(c.params[0]));
    return { ok: true };
  });

  // resumes
  route('GET', '/api/resumes', () => store.listResumes());
  route('POST', '/api/resumes', async (c) => {
    const nameHeader = String(c.req.headers['x-file-name'] ?? 'resume');
    let fileName = 'resume';
    try {
      fileName = decodeURIComponent(nameHeader).slice(0, 160);
    } catch {
      /* keep default */
    }
    const buf = await c.raw(MAX_RESUME_BYTES + 1024);
    let text: string;
    try {
      text = await extractResumeText(buf, fileName);
    } catch (e) {
      throw new HttpError(422, e instanceof Error ? e.message : 'Could not read resume');
    }
    return store.addResume(fileName, parseResumeText(text), text, true);
  });
  route('PUT', '/api/resumes/:id/activate', (c) => {
    if (!store.setActiveResume(numParam(c.params[0]))) throw new HttpError(404, 'Resume not found');
    return store.listResumes();
  });
  route('DELETE', '/api/resumes/:id', (c) => {
    store.deleteResume(numParam(c.params[0]));
    return store.listResumes();
  });

  // speech-to-text (cloud / self-hosted Whisper)
  route('POST', '/api/stt', async (c) => {
    const lang = c.url.searchParams.get('language');
    const wav = await c.raw(12 * 1024 * 1024);
    const ctrl = new AbortController();
    c.res.on('close', () => {
      if (!c.res.writableEnded) ctrl.abort();
    });
    try {
      return await transcribeCloud(store, wav, { language: lang === 'en' || lang === 'hi' ? lang : 'auto', signal: ctrl.signal });
    } catch (e) {
      if (e instanceof ProviderError) throw new HttpError(e.kind === 'auth' ? 401 : e.kind === 'bad_request' ? 400 : 502, e.message);
      throw e;
    }
  });

  // privacy
  route('DELETE', '/api/data', () => {
    store.clearAllUserData();
    engine.clearContext();
    return { ok: true };
  });

  // --------------------------------------------------------------- http server
  const allowed = new Set(opts.allowedOrigins);

  const server: Server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    const originOk = !origin || allowed.has(origin);
    if (origin && originOk) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-File-Name');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    const send = (status: number, body: unknown) => {
      if (res.headersSent) return;
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(body));
    };

    try {
      if (!originOk) throw new HttpError(403, 'Origin not allowed');
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        return void res.end();
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const auth = String(req.headers.authorization ?? '');
      if (!auth.startsWith('Bearer ') || !safeEqual(auth.slice(7), opts.token)) throw new HttpError(401, 'Unauthorized');

      const match = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
      if (!match) throw new HttpError(404, 'Not found');
      const params = (match.re.exec(url.pathname) ?? []).slice(1).map(decodeURIComponent);
      const ctx: Ctx = {
        req,
        res,
        url,
        params,
        json: async <T>() => {
          const body = await readBody(req, 1024 * 1024);
          try {
            return JSON.parse(body.toString('utf8') || '{}') as T;
          } catch {
            throw new HttpError(400, 'Invalid JSON');
          }
        },
        raw: (max) => readBody(req, max),
      };
      const out = await match.handler(ctx);
      send(200, out ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.message });
      log.error('unhandled route error:', e);
      send(500, { error: 'Internal error' });
    }
  });

  // ----------------------------------------------------------------- websocket
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const origin = req.headers.origin;
      if (url.pathname !== '/ws') throw new HttpError(404, 'Not found');
      if (origin && !allowed.has(origin)) throw new HttpError(403, 'Origin not allowed');
      if (!safeEqual(url.searchParams.get('token') ?? '', opts.token)) throw new HttpError(401, 'Unauthorized');
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 400;
      socket.write(`HTTP/1.1 ${status} ${status === 401 ? 'Unauthorized' : 'Error'}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket) => {
    const active = new Map<string, { ctrl: AbortController; kind: AskMessage['kind'] }>();
    let alive = true;
    ws.on('pong', () => (alive = true));
    const ping = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, 25_000);

    const emit = (e: ServerEvent) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(e));
    };
    emit({ type: 'hello', version: opts.version });

    ws.on('message', (data) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (!isObj(parsed)) return;
      const msg = parsed as unknown as ClientMessage;

      if (msg.type === 'cancel' && typeof msg.id === 'string') {
        active.get(msg.id)?.ctrl.abort();
        return;
      }

      const ask = validateAsk(parsed);
      if (!ask) {
        const id = typeof parsed.id === 'string' ? parsed.id : 'unknown';
        return emit({ type: 'answer.error', id, message: 'Invalid request.' });
      }
      if (active.has(ask.id)) return;

      if (ask.kind === 'interview' && store.getSettings().answer.autoInterrupt) {
        for (const [, a] of active) if (a.kind === 'interview') a.ctrl.abort();
      }

      const ctrl = new AbortController();
      active.set(ask.id, { ctrl, kind: ask.kind });
      void engine.run(ask, emit, ctrl.signal).finally(() => active.delete(ask.id));
    });

    ws.on('close', () => {
      clearInterval(ping);
      for (const [, a] of active) a.ctrl.abort();
      active.clear();
    });
    ws.on('error', (e) => log.warn('ws error:', e));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  log.info(`backend listening on 127.0.0.1:${port}`);

  return {
    port,
    store,
    engine,
    close: () =>
      new Promise<void>((resolve) => {
        for (const c of wss.clients) c.terminate();
        wss.close();
        server.closeAllConnections();
        server.close(() => {
          try {
            store.close();
          } catch {
            /* already closed */
          }
          resolve();
        });
      }),
  };
}
