import { afterEach, describe, expect, it } from 'vitest';
import { createProvider } from '../../src/server/ai/providers';
import { ProviderError } from '../../src/server/ai/providers/types';
import type { LLMProvider } from '../../src/server/ai/providers';
import { anthropicStream, geminiStream, json, ollamaStream, openaiStream, startFake } from '../helpers/fakeServers';
import type { FakeServer } from '../helpers/fakeServers';

const servers: FakeServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});
const fake = async (h: Parameters<typeof startFake>[0]) => {
  const s = await startFake(h);
  servers.push(s);
  return s;
};

async function collect(p: LLMProvider, signal?: AbortSignal): Promise<string> {
  let out = '';
  for await (const d of p.stream([{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }], { model: 'm', temperature: 0.3, maxTokens: 100, signal })) out += d;
  return out;
}

describe('Ollama', () => {
  it('streams NDJSON and sends options', async () => {
    const s = await fake((_req, res) => ollamaStream(res, ['Hel', 'lo ', 'world']));
    const p = createProvider('ollama', { baseUrl: s.url, apiKey: null, label: 'Ollama' });
    expect(await collect(p)).toBe('Hello world');
    const body = JSON.parse(s.requests[0].body);
    expect(body.options).toEqual({ temperature: 0.3, num_predict: 100 });
    expect(body.messages[0].role).toBe('system');
    expect(s.requests[0].url).toBe('/api/chat');
  });
  it('lists models and detects a missing model', async () => {
    const s = await fake((req, res) => {
      if (req.url === '/api/tags') return json(res, 200, { models: [{ name: 'llama3.1:8b' }, { name: 'qwen2.5:7b' }] });
      return ollamaStream(res, ['OK']);
    });
    const p = createProvider('ollama', { baseUrl: s.url, apiKey: null, label: 'Ollama' });
    expect(await p.listModels()).toEqual(['llama3.1:8b', 'qwen2.5:7b']);
    const bad = await p.test('mistral');
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain('ollama pull mistral');
    const good = await p.test('llama3.1:8b');
    expect(good.ok).toBe(true);
  });
  it('gives a helpful message when Ollama is not running', async () => {
    // grab a port that is guaranteed to be closed
    const tmp = await startFake((_q, res) => void res.end());
    const closedUrl = tmp.url;
    await tmp.close();
    const p = createProvider('ollama', { baseUrl: closedUrl, apiKey: null, label: 'Ollama' });
    await expect(collect(p)).rejects.toThrow(/Cannot connect to Ollama/);
    const r = await p.test('x');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/Is it running/);
  });
  it('maps 404 to "model not installed"', async () => {
    const s = await fake((_req, res) => json(res, 404, { error: 'model not found' }));
    const p = createProvider('ollama', { baseUrl: s.url, apiKey: null, label: 'Ollama' });
    await expect(collect(p)).rejects.toThrow(/ollama pull/);
  });
});

describe('OpenAI-compatible', () => {
  it('streams SSE, sends bearer key, handles events split across packets', async () => {
    const s = await fake((_req, res) => openaiStream(res, ['Hello', ', ', 'there'], { split: true }));
    const p = createProvider('openai', { baseUrl: s.url + '/v1', apiKey: 'sk-test-12345678', label: 'OpenAI' });
    expect(await collect(p)).toBe('Hello, there');
    expect(s.requests[0].headers.authorization).toBe('Bearer sk-test-12345678');
    expect(s.requests[0].url).toBe('/v1/chat/completions');
    const body = JSON.parse(s.requests[0].body);
    expect(body.stream).toBe(true);
    expect(body.max_tokens).toBe(100); // non-api.openai.com hosts use max_tokens
  });
  it('maps 401 to an API-key error that never echoes the key', async () => {
    const s = await fake((_req, res) => json(res, 401, { error: { message: 'Incorrect API key provided: sk-test-12345678' } }));
    const p = createProvider('openai', { baseUrl: s.url + '/v1', apiKey: 'sk-test-12345678', label: 'OpenAI' });
    const err = await collect(p).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.kind).toBe('auth');
    expect(err.message).toContain('rejected the API key');
    expect(err.message).not.toContain('sk-test-12345678');
  });
  it('retries without temperature when the model rejects it', async () => {
    let calls = 0;
    const s = await fake((_req, res, body) => {
      calls++;
      if (JSON.parse(body).temperature !== undefined) return json(res, 400, { error: { message: "Unsupported value: 'temperature' does not support 0.3 with this model." } });
      return openaiStream(res, ['ok']);
    });
    const p = createProvider('openai', { baseUrl: s.url + '/v1', apiKey: 'sk-test-12345678', label: 'OpenAI' });
    expect(await collect(p)).toBe('ok');
    expect(calls).toBe(2);
  });
  it('lists models', async () => {
    const s = await fake((_req, res) => json(res, 200, { data: [{ id: 'b' }, { id: 'a' }] }));
    const p = createProvider('openai', { baseUrl: s.url + '/v1', apiKey: 'k', label: 'x' });
    expect(await p.listModels()).toEqual(['a', 'b']);
  });
  it('supports cancellation mid-stream', async () => {
    const s = await fake((_req, res) => openaiStream(res, Array.from({ length: 200 }, (_, i) => `t${i} `), { delayMs: 10 }));
    const p = createProvider('openai', { baseUrl: s.url + '/v1', apiKey: 'k', label: 'x' });
    const ctrl = new AbortController();
    let n = 0;
    const run = (async () => {
      for await (const _ of p.stream([{ role: 'user', content: 'hi' }], { model: 'm', temperature: 0, maxTokens: 10, signal: ctrl.signal })) {
        if (++n === 3) ctrl.abort();
      }
    })();
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(n).toBeLessThan(10);
  });
  it('test() succeeds when /models is missing (custom endpoints)', async () => {
    const s = await fake((req, res) => (req.url?.endsWith('/models') ? json(res, 404, { error: 'nope' }) : openaiStream(res, ['OK'])));
    const p = createProvider('openai', { baseUrl: s.url + '/v1', apiKey: null, label: 'LM Studio' });
    expect((await p.test('local')).ok).toBe(true);
  });
});

describe('Anthropic', () => {
  it('streams text deltas and puts system prompt in the top-level field', async () => {
    const s = await fake((_req, res) => anthropicStream(res, ['Hi ', 'there']));
    const p = createProvider('anthropic', { baseUrl: s.url, apiKey: 'sk-ant-test-1234567', label: 'Anthropic' });
    expect(await collect(p)).toBe('Hi there');
    const rec = s.requests[0];
    expect(rec.url).toBe('/v1/messages');
    expect(rec.headers['x-api-key']).toBe('sk-ant-test-1234567');
    expect(rec.headers['anthropic-version']).toBeTruthy();
    const body = JSON.parse(rec.body);
    expect(body.system).toBe('sys');
    expect(body.messages).toEqual([{ role: 'user', content: 'hi' }]);
    expect(body.max_tokens).toBe(100);
  });
  it('surfaces stream errors', async () => {
    const s = await fake((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('event: error\ndata: {"type":"error","error":{"message":"Overloaded"}}\n\n');
    });
    const p = createProvider('anthropic', { baseUrl: s.url, apiKey: 'k', label: 'Anthropic' });
    await expect(collect(p)).rejects.toThrow(/Overloaded/);
  });
});

describe('Gemini', () => {
  it('streams, maps roles and sends the key in a header', async () => {
    const s = await fake((_req, res) => geminiStream(res, ['One ', 'two']));
    const p = createProvider('gemini', { baseUrl: s.url, apiKey: 'AIzaTESTKEY0123456789abcdef', label: 'Gemini' });
    let out = '';
    for await (const d of p.stream(
      [{ role: 'system', content: 'sys' }, { role: 'user', content: 'q1' }, { role: 'assistant', content: 'a1' }, { role: 'user', content: 'q2' }],
      { model: 'gemini-2.0-flash', temperature: 0.2, maxTokens: 50 },
    )) out += d;
    expect(out).toBe('One two');
    const rec = s.requests[0];
    expect(rec.url).toBe('/v1beta/models/gemini-2.0-flash:streamGenerateContent?alt=sse');
    expect(rec.url).not.toContain('AIza');
    expect(rec.headers['x-goog-api-key']).toBe('AIzaTESTKEY0123456789abcdef');
    const body = JSON.parse(rec.body);
    expect(body.systemInstruction.parts[0].text).toBe('sys');
    expect(body.contents.map((c: { role: string }) => c.role)).toEqual(['user', 'model', 'user']);
    expect(body.generationConfig).toEqual({ temperature: 0.2, maxOutputTokens: 50 });
  });
  it('lists only generateContent models', async () => {
    const s = await fake((_req, res) =>
      json(res, 200, { models: [{ name: 'models/gemini-2.0-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed', supportedGenerationMethods: ['embedContent'] }] }),
    );
    const p = createProvider('gemini', { baseUrl: s.url, apiKey: 'k', label: 'Gemini' });
    expect(await p.listModels()).toEqual(['gemini-2.0-flash']);
  });
});
