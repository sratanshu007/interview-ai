import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';

export interface Recorded {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

export interface FakeServer {
  url: string;
  port: number;
  requests: Recorded[];
  close(): Promise<void>;
}

export async function startFake(
  handler: (req: IncomingMessage, res: ServerResponse, body: string, rec: Recorded) => void | Promise<void>,
): Promise<FakeServer> {
  const requests: Recorded[] = [];
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks).toString('utf8');
    const rec: Recorded = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body };
    requests.push(rec);
    await handler(req, res, body, rec);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requests,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Streams Ollama NDJSON chunks. */
export async function ollamaStream(res: ServerResponse, parts: string[], delayMs = 0): Promise<void> {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
  for (const p of parts) {
    if (res.destroyed) return;
    res.write(JSON.stringify({ message: { role: 'assistant', content: p }, done: false }) + '\n');
    if (delayMs) await sleep(delayMs);
  }
  res.end(JSON.stringify({ message: { role: 'assistant', content: '' }, done: true }) + '\n');
}

/** Streams OpenAI-style SSE chunks. Splits one event across two TCP writes when `split` is set. */
export async function openaiStream(res: ServerResponse, parts: string[], opts: { delayMs?: number; split?: boolean } = {}): Promise<void> {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const p of parts) {
    if (res.destroyed) return;
    const ev = `data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`;
    if (opts.split) {
      res.write(ev.slice(0, 10));
      await sleep(2);
      res.write(ev.slice(10));
    } else res.write(ev);
    if (opts.delayMs) await sleep(opts.delayMs);
  }
  res.end('data: [DONE]\n\n');
}

export function anthropicStream(res: ServerResponse, parts: string[]): void {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write('event: message_start\ndata: {"type":"message_start"}\n\n');
  for (const p of parts) {
    res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: p } })}\n\n`);
  }
  res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
}

export function geminiStream(res: ServerResponse, parts: string[]): void {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const p of parts) {
    res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: p }] } }] })}\n\n`);
  }
  res.end();
}

export function sectionedAnswer(text = 'A closure is a function that keeps access to its outer scope.'): string[] {
  return ['## ANSWER\n', text, '\n\n## EXAMPLE\n', 'A counter factory.', '\n\n## FOLLOWUPS\n', '- What is a memory leak?\n', '- What is hoisting?\n'];
}

export const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};
