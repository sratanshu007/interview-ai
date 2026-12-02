import type { ChatMessage } from '../../../shared/prompts';
import { BaseProvider } from './base';
import { joinUrl, providerFetch, readSSE } from './http';
import type { StreamOptions } from './types';
import { ProviderError } from './types';

interface OpenAIChunk {
  choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
  error?: { message?: string };
}

/** OpenAI Chat Completions protocol - also used by OpenRouter, Groq, LM Studio, llama.cpp, vLLM, ... */
export class OpenAICompatProvider extends BaseProvider {
  private get isOpenAI(): boolean {
    return /(^|\.)api\.openai\.com$/.test(new URL(this.init.baseUrl).host);
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.init.apiKey) h.Authorization = `Bearer ${this.init.apiKey}`;
    if (new URL(this.init.baseUrl).host.includes('openrouter.ai')) {
      h['X-Title'] = 'InterviewAI';
    }
    return h;
  }

  async *stream(messages: ChatMessage[], opts: StreamOptions): AsyncGenerator<string> {
    // Newer OpenAI models reject max_tokens / non-default temperature: adapt once on a 400.
    let useCompletionTokens = this.isOpenAI;
    let sendTemperature = true;
    let res: Response | null = null;

    for (let attempt = 0; attempt < 3 && !res; attempt++) {
      const body: Record<string, unknown> = { model: opts.model, messages, stream: true };
      if (sendTemperature) body.temperature = opts.temperature;
      body[useCompletionTokens ? 'max_completion_tokens' : 'max_tokens'] = opts.maxTokens;
      try {
        res = await providerFetch(
          joinUrl(this.init.baseUrl, '/chat/completions'),
          { method: 'POST', headers: this.headers(), body: JSON.stringify(body) },
          { label: this.init.label, signal: opts.signal, firstByteTimeoutMs: 120_000 },
        );
      } catch (e) {
        if (!(e instanceof ProviderError) || e.kind !== 'bad_request') throw e;
        const msg = e.message.toLowerCase();
        if (sendTemperature && msg.includes('temperature')) sendTemperature = false;
        else if (!useCompletionTokens && msg.includes('max_completion_tokens')) useCompletionTokens = true;
        else if (useCompletionTokens && msg.includes('max_tokens') && !msg.includes('max_completion_tokens')) useCompletionTokens = false;
        else throw e;
      }
    }
    if (!res) throw new ProviderError(`${this.init.label}: request was rejected.`, 400, 'bad_request');

    for await (const ev of readSSE(res)) {
      if (ev.data.trim() === '[DONE]') return;
      let json: OpenAIChunk;
      try {
        json = JSON.parse(ev.data) as OpenAIChunk;
      } catch {
        continue;
      }
      if (json.error) throw new ProviderError(`${this.init.label}: ${json.error.message ?? 'stream error'}`, undefined, 'server');
      const text = json.choices?.[0]?.delta?.content;
      if (text) yield text;
    }
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    const res = await providerFetch(
      joinUrl(this.init.baseUrl, '/models'),
      { method: 'GET', headers: this.headers() },
      { label: this.init.label, signal, firstByteTimeoutMs: 15_000 },
    );
    const json = (await res.json()) as { data?: { id: string }[] };
    return (json.data ?? []).map((m) => m.id).sort();
  }
}
