import type { ChatMessage } from '../../../shared/prompts';
import { BaseProvider } from './base';
import { joinUrl, providerFetch, readSSE } from './http';
import type { StreamOptions } from './types';
import { ProviderError } from './types';

interface GeminiChunk {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string };
}

export class GeminiProvider extends BaseProvider {
  // The key is sent in a header (not the URL) so it can never end up in a logged URL.
  private headers(): Record<string, string> {
    return { 'Content-Type': 'application/json', 'x-goog-api-key': this.init.apiKey ?? '' };
  }

  async *stream(messages: ChatMessage[], opts: StreamOptions): AsyncGenerator<string> {
    const system = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));

    const model = encodeURIComponent(opts.model.replace(/^models\//, ''));
    const res = await providerFetch(
      joinUrl(this.init.baseUrl, `/v1beta/models/${model}:streamGenerateContent?alt=sse`),
      {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({
          systemInstruction: system ? { parts: [{ text: system }] } : undefined,
          contents,
          generationConfig: { temperature: opts.temperature, maxOutputTokens: opts.maxTokens },
        }),
      },
      { label: this.init.label, signal: opts.signal },
    );

    for await (const ev of readSSE(res)) {
      let json: GeminiChunk;
      try {
        json = JSON.parse(ev.data) as GeminiChunk;
      } catch {
        continue;
      }
      if (json.error) throw new ProviderError(`${this.init.label}: ${json.error.message ?? 'stream error'}`, undefined, 'server');
      if (json.promptFeedback?.blockReason)
        throw new ProviderError(`${this.init.label} blocked the prompt (${json.promptFeedback.blockReason}).`, undefined, 'bad_request');
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      for (const p of parts) if (p.text) yield p.text;
    }
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    const res = await providerFetch(
      joinUrl(this.init.baseUrl, '/v1beta/models?pageSize=200'),
      { method: 'GET', headers: this.headers() },
      { label: this.init.label, signal, firstByteTimeoutMs: 15_000 },
    );
    const json = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
    return (json.models ?? [])
      .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => m.name.replace(/^models\//, ''))
      .sort();
  }
}
