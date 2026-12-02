import { redact } from '../../logger';
import { ProviderError } from './types';

export function joinUrl(base: string, path: string): string {
  return base.replace(/\/+$/, '') + '/' + path.replace(/^\/+/, '');
}

export function isAbort(e: unknown): boolean {
  return e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError');
}

/** fetch() that maps network failures and HTTP errors to friendly ProviderErrors. */
export async function providerFetch(
  url: string,
  init: RequestInit,
  ctx: { label: string; firstByteTimeoutMs?: number; signal?: AbortSignal },
): Promise<Response> {
  const timeout = ctx.firstByteTimeoutMs ?? 120_000;
  const signals: AbortSignal[] = [AbortSignal.timeout(timeout)];
  if (ctx.signal) signals.push(ctx.signal);
  const signal = AbortSignal.any(signals);

  let res: Response;
  try {
    res = await fetch(url, { ...init, signal });
  } catch (e) {
    if (ctx.signal?.aborted) throw e; // user cancellation
    if (isAbort(e)) throw new ProviderError(`${ctx.label} did not respond within ${Math.round(timeout / 1000)}s.`, undefined, 'network');
    const cause = (e as { cause?: { code?: string; message?: string } }).cause;
    const code = cause?.code ?? '';
    if (code === 'ECONNREFUSED')
      throw new ProviderError(`Cannot connect to ${ctx.label} at ${new URL(url).origin}. Is it running?`, undefined, 'network');
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN')
      throw new ProviderError(`Cannot resolve ${new URL(url).host}. Check your internet connection.`, undefined, 'network');
    throw new ProviderError(`Network error talking to ${ctx.label}: ${redact(cause?.message ?? (e as Error).message)}`, undefined, 'network');
  }

  if (!res.ok) throw await httpError(res, ctx.label);
  return res;
}

async function httpError(res: Response, label: string): Promise<ProviderError> {
  let body = '';
  try {
    body = redact((await res.text()).slice(0, 600));
  } catch {
    /* ignore */
  }
  let detail = body;
  try {
    const j = JSON.parse(body);
    detail = j?.error?.message ?? j?.error ?? j?.message ?? body;
    if (typeof detail !== 'string') detail = JSON.stringify(detail);
  } catch {
    /* not JSON */
  }
  detail = detail.slice(0, 300);
  const s = res.status;
  if (s === 401 || s === 403)
    return new ProviderError(`${label} rejected the API key (HTTP ${s}). Check the key in Models settings.${detail ? ' ' + detail : ''}`, s, 'auth');
  if (s === 404) return new ProviderError(`${label}: model or endpoint not found (HTTP 404). ${detail}`.trim(), s, 'not_found');
  if (s === 429) return new ProviderError(`${label}: rate limit or quota exceeded (HTTP 429). ${detail}`.trim(), s, 'rate_limit');
  if (s === 400 || s === 422) return new ProviderError(`${label}: bad request (HTTP ${s}). ${detail}`.trim(), s, 'bad_request');
  if (s >= 500) return new ProviderError(`${label} server error (HTTP ${s}). ${detail}`.trim(), s, 'server');
  return new ProviderError(`${label} returned HTTP ${s}. ${detail}`.trim(), s, 'unknown');
}

/** Parses a Server-Sent-Events body into {event, data} records. */
export async function* readSSE(res: Response): AsyncGenerator<{ event: string | null; data: string }> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx: number;
      // events are separated by a blank line (\n\n or \r\n\r\n)
      while ((idx = buf.search(/\r?\n\r?\n/)) !== -1) {
        const raw = buf.slice(0, idx);
        buf = buf.slice(idx).replace(/^\r?\n\r?\n/, '');
        const ev = parseSseBlock(raw);
        if (ev) yield ev;
      }
    }
    buf += decoder.decode();
    const tail = parseSseBlock(buf);
    if (tail) yield tail;
  } finally {
    reader.releaseLock();
  }
}

function parseSseBlock(raw: string): { event: string | null; data: string } | null {
  let event: string | null = null;
  const data: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith(':')) continue;
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  return data.length ? { event, data: data.join('\n') } : null;
}

/** Parses newline-delimited JSON (Ollama). */
export async function* readNDJSON(res: Response): AsyncGenerator<unknown> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) yield JSON.parse(line);
      }
    }
    const tail = (buf + decoder.decode()).trim();
    if (tail) yield JSON.parse(tail);
  } finally {
    reader.releaseLock();
  }
}
