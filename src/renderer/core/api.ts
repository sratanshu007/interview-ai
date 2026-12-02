import type { ClientMessage, ServerEvent } from '../../shared/protocol';
import type {
  AppSettings,
  ConnectionTestResult,
  HealthInfo,
  ProviderId,
  ProviderStatus,
  ResumeRecord,
  SessionRecord,
  SttResult,
  TurnRecord,
} from '../../shared/types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Typed client for the embedded backend. The token is a per-launch secret held only in memory. */
export class Api {
  constructor(
    private readonly port: number,
    private readonly token: string,
  ) {}

  private async req<T>(method: string, path: string, body?: BodyInit | object, headers: Record<string, string> = {}): Promise<T> {
    const isRaw = body instanceof Blob || body instanceof ArrayBuffer || body instanceof Uint8Array;
    let res: Response;
    try {
      res = await fetch(`http://127.0.0.1:${this.port}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          ...(body !== undefined && !isRaw ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : isRaw ? (body as BodyInit) : JSON.stringify(body),
      });
    } catch {
      throw new ApiError('Cannot reach the InterviewAI backend. Restart the app.', 0);
    }
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      /* empty body */
    }
    if (!res.ok) throw new ApiError((data as { error?: string } | null)?.error ?? `Request failed (${res.status})`, res.status);
    return data as T;
  }

  health = () => this.req<HealthInfo>('GET', '/api/health');
  getSettings = () => this.req<AppSettings>('GET', '/api/settings');
  putSettings = (patch: unknown) => this.req<AppSettings>('PUT', '/api/settings', patch as object);

  providers = () => this.req<ProviderStatus[]>('GET', '/api/providers');
  saveKey = (id: ProviderId, key: string) => this.req<ProviderStatus>('PUT', `/api/providers/${id}/key`, { key });
  deleteKey = (id: ProviderId) => this.req<ProviderStatus>('DELETE', `/api/providers/${id}/key`);
  testProvider = (id: ProviderId, override: { baseUrl?: string; model?: string }) =>
    this.req<ConnectionTestResult>('POST', `/api/providers/${id}/test`, override);
  listModels = (id: ProviderId) => this.req<{ models: string[] }>('GET', `/api/providers/${id}/models`);

  sessions = () => this.req<SessionRecord[]>('GET', '/api/sessions');
  createSession = (title?: string, mode?: SessionRecord['mode']) => this.req<SessionRecord>('POST', '/api/sessions', { title, mode });
  renameSession = (id: number, title: string) => this.req<SessionRecord>('PATCH', `/api/sessions/${id}`, { title });
  endSession = (id: number) => this.req<SessionRecord>('POST', `/api/sessions/${id}/end`, {});
  deleteSession = (id: number) => this.req<{ ok: true }>('DELETE', `/api/sessions/${id}`);
  turns = (sessionId: number) => this.req<TurnRecord[]>('GET', `/api/sessions/${sessionId}/turns`);
  exportSession = (sessionId: number) => this.req<{ markdown: string }>('GET', `/api/sessions/${sessionId}/export`);
  deleteTurn = (id: number) => this.req<{ ok: true }>('DELETE', `/api/turns/${id}`);

  resumes = () => this.req<ResumeRecord[]>('GET', '/api/resumes');
  uploadResume = (file: File) =>
    this.req<ResumeRecord>('POST', '/api/resumes', file, { 'X-File-Name': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' });
  activateResume = (id: number) => this.req<ResumeRecord[]>('PUT', `/api/resumes/${id}/activate`, {});
  deleteResume = (id: number) => this.req<ResumeRecord[]>('DELETE', `/api/resumes/${id}`);

  stt = (wav: Uint8Array, language: 'en' | 'hi' | 'auto', signal?: AbortSignal) =>
    this.req<SttResult>('POST', `/api/stt?language=${language}`, wav.slice().buffer as ArrayBuffer, { 'Content-Type': 'audio/wav' }).then((r) => {
      void signal;
      return r;
    });

  clearAllData = () => this.req<{ ok: true }>('DELETE', '/api/data');

  socket(handlers: { onEvent(e: ServerEvent): void; onState(s: 'connecting' | 'open' | 'closed'): void }): WsConnection {
    return new WsConnection(`ws://127.0.0.1:${this.port}/ws?token=${encodeURIComponent(this.token)}`, handlers);
  }
}

/** WebSocket with automatic reconnect (exponential back-off). */
export class WsConnection {
  private ws: WebSocket | null = null;
  private closedByUser = false;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly url: string,
    private readonly handlers: { onEvent(e: ServerEvent): void; onState(s: 'connecting' | 'open' | 'closed'): void },
  ) {
    this.connect();
  }

  private connect(): void {
    this.handlers.onState('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.handlers.onState('open');
    };
    ws.onmessage = (m) => {
      try {
        this.handlers.onEvent(JSON.parse(String(m.data)) as ServerEvent);
      } catch {
        /* ignore malformed frame */
      }
    };
    ws.onclose = () => {
      this.handlers.onState('closed');
      if (this.closedByUser) return;
      const delay = Math.min(5000, 300 * 2 ** this.retry++);
      this.timer = setTimeout(() => this.connect(), delay);
    };
    ws.onerror = () => ws.close();
  }

  get isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  send(msg: ClientMessage): boolean {
    if (!this.isOpen) return false;
    this.ws!.send(JSON.stringify(msg));
    return true;
  }

  close(): void {
    this.closedByUser = true;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close();
  }
}
