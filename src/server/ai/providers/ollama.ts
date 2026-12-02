import type { ChatMessage } from '../../../shared/prompts';
import { BaseProvider } from './base';
import { joinUrl, providerFetch, readNDJSON } from './http';
import type { StreamOptions } from './types';
import { ProviderError } from './types';

interface OllamaChunk {
  message?: { content?: string };
  error?: string;
  done?: boolean;
}

export class OllamaProvider extends BaseProvider {
  async *stream(messages: ChatMessage[], opts: StreamOptions): AsyncGenerator<string> {
    const res = await providerFetch(
      joinUrl(this.init.baseUrl, '/api/chat'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: opts.model,
          messages,
          stream: true,
          keep_alive: '30m',
          options: { temperature: opts.temperature, num_predict: opts.maxTokens },
        }),
      },
      { label: 'Ollama', signal: opts.signal, firstByteTimeoutMs: 180_000 }, // cold model loads can be slow
    ).catch((e) => {
      if (e instanceof ProviderError && e.kind === 'not_found') {
        throw new ProviderError(`Ollama: model "${opts.model}" is not installed. Run: ollama pull ${opts.model}`, 404, 'not_found');
      }
      throw e;
    });

    for await (const raw of readNDJSON(res)) {
      const chunk = raw as OllamaChunk;
      if (chunk.error) throw new ProviderError(`Ollama: ${chunk.error}`, undefined, 'server');
      const text = chunk.message?.content;
      if (text) yield text;
      if (chunk.done) return;
    }
  }

  protected override modelMissingMessage(models: string[], model: string): string | null {
    if (models.length === 0) return `Connected to Ollama, but no models are installed. Run: ollama pull ${model}`;
    const wanted = model.includes(':') ? model : `${model}:latest`;
    return models.includes(model) || models.includes(wanted)
      ? null
      : `Connected to Ollama, but model "${model}" is not installed. Run: ollama pull ${model}`;
  }

  async listModels(signal?: AbortSignal): Promise<string[]> {
    const res = await providerFetch(joinUrl(this.init.baseUrl, '/api/tags'), { method: 'GET' }, { label: 'Ollama', signal, firstByteTimeoutMs: 15_000 });
    const json = (await res.json()) as { models?: { name: string }[] };
    return (json.models ?? []).map((m) => m.name).sort();
  }
}
