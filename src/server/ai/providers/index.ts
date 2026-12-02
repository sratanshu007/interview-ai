import type { ProviderProtocol } from '../../../shared/types';
import { AnthropicProvider } from './anthropic';
import { GeminiProvider } from './gemini';
import { OllamaProvider } from './ollama';
import { OpenAICompatProvider } from './openai';
import type { LLMProvider, ProviderInit } from './types';

export function createProvider(protocol: ProviderProtocol, init: ProviderInit): LLMProvider {
  switch (protocol) {
    case 'ollama':
      return new OllamaProvider(init);
    case 'openai':
      return new OpenAICompatProvider(init);
    case 'anthropic':
      return new AnthropicProvider(init);
    case 'gemini':
      return new GeminiProvider(init);
  }
}

export type { LLMProvider, StreamOptions } from './types';
export { ProviderError } from './types';
