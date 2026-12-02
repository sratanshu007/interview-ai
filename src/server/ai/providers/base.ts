import type { ChatMessage } from '../../../shared/prompts';
import type { ConnectionTestResult } from '../../../shared/types';
import { isAbort } from './http';
import type { LLMProvider, ProviderInit, StreamOptions } from './types';
import { ProviderError } from './types';

export abstract class BaseProvider implements LLMProvider {
  constructor(protected readonly init: ProviderInit) {}

  abstract stream(messages: ChatMessage[], opts: StreamOptions): AsyncGenerator<string>;
  abstract listModels(signal?: AbortSignal): Promise<string[]>;

  /** Providers that can tell up front that a model is unavailable return a human-readable message. */
  protected modelMissingMessage(_models: string[], _model: string): string | null {
    return null;
  }

  /** Shared implementation: list models (best effort), then run a tiny generation. */
  async test(model: string): Promise<ConnectionTestResult> {
    const started = Date.now();
    let models: string[] | undefined;
    try {
      models = await this.listModels(AbortSignal.timeout(15_000));
    } catch (e) {
      // Some endpoints (custom/openai-compatible) have no /models - only fail on auth/network errors.
      if (e instanceof ProviderError && (e.kind === 'auth' || e.kind === 'network')) {
        return { ok: false, message: e.message };
      }
    }
    const missing = models ? this.modelMissingMessage(models, model) : null;
    if (missing) return { ok: false, message: missing, models, latencyMs: Date.now() - started };
    try {
      const ctrl = new AbortController();
      let got = '';
      for await (const chunk of this.stream(
        [{ role: 'user', content: 'Reply with the single word: OK' }],
        { model, temperature: 0, maxTokens: 16, signal: ctrl.signal },
      )) {
        got += chunk;
        if (got.trim().length > 0) {
          ctrl.abort();
          break;
        }
      }
      return {
        ok: true,
        message: `Connected to ${this.init.label}. Model "${model}" responded in ${Date.now() - started} ms.`,
        latencyMs: Date.now() - started,
        models,
      };
    } catch (e) {
      if (isAbort(e)) {
        return { ok: true, message: `Connected to ${this.init.label}. Model "${model}" is responding.`, latencyMs: Date.now() - started, models };
      }
      return { ok: false, message: e instanceof Error ? e.message : String(e), models };
    }
  }
}
