import type { ChatMessage } from '../../../shared/prompts';
import type { ConnectionTestResult } from '../../../shared/types';

export interface StreamOptions {
  model: string;
  temperature: number;
  maxTokens: number;
  signal?: AbortSignal;
}

export interface LLMProvider {
  /** Streams text deltas. Throws ProviderError on failure, AbortError on cancellation. */
  stream(messages: ChatMessage[], opts: StreamOptions): AsyncGenerator<string>;
  listModels(signal?: AbortSignal): Promise<string[]>;
  /** Verifies connectivity + credentials + that `model` can generate. Never throws. */
  test(model: string): Promise<ConnectionTestResult>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly kind: 'auth' | 'not_found' | 'rate_limit' | 'network' | 'bad_request' | 'server' | 'unknown' = 'unknown',
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface ProviderInit {
  baseUrl: string;
  apiKey: string | null;
  label: string;
}
