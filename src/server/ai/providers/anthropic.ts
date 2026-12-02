import type { ChatMessage } from '../../../shared/prompts';
import { BaseProvider } from './base';
import { joinUrl, providerFetch, readSSE } from './http';
import type { StreamOptions } from './types';
import { ProviderError } from './types';

export class AnthropicProvider extends BaseProvider {
  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'x-api-key': this.init.apiKey ?? '',
      'anthropic-version': '2023-06-01',
    };
  }

  async *stream(messages: ChatMessage[], opts: StreamOptions): AsyncGenerator<string> {
    const system = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const convo = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content }));

    const res = await providerFetch(
      joinUrl(this.init.baseUrl, '/v1/messages'),
      {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({
          model: opts.model,
          max_tokens: opts.maxTokens,
          temperature: Math.min(1, Math.max(0, opts.temperature)),
          system: system || undefined,
          messages: convo,
          stream: true,
        }),
      },
      { label: this.init.label, signal: opts.signal },
    );

    for await (const ev of readSSE(res)) {
      let json: { type?: string; delta?: { type?: string; text?: string }; error?: { message?: string } };
      try {
        json = JSON.parse(ev.data);
      } catch {
        continue;
      }
      if (json.type === 'error') throw new ProviderError(`${this.init.label}: ${json.error?.message ?? 'stream error'}`, undefined, 'server');
      if (json.type === 'content_block_delta' && json.delta?.type === 'text_delta' && json.delta.text) yield json.delta.text;
      if (json.type === 'message_stop') return;
    }
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    const res = await providerFetch(
      joinUrl(this.init.baseUrl, '/v1/models?limit=100'),
      { method: 'GET', headers: this.headers() },
      { label: this.init.label, signal, firstByteTimeoutMs: 15_000 },
    );
    const json = (await res.json()) as { data?: { id: string }[] };
    return (json.data ?? []).map((m) => m.id).sort();
  }
}
