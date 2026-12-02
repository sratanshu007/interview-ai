import { PROVIDERS, PROVIDER_IDS } from '../../shared/providers';
import { activeProviderId } from '../../shared/settings';
import type { ConnectionTestResult, ProviderConfig, ProviderId, ProviderInfo, ProviderStatus } from '../../shared/types';
import type { Store } from '../db/store';
import { createProvider } from './providers';
import type { LLMProvider } from './providers';
import { ProviderError } from './providers/types';

export interface ResolvedProvider {
  id: ProviderId;
  info: ProviderInfo;
  config: ProviderConfig;
  provider: LLMProvider;
}

/** Resolves provider configuration + stored credentials into callable providers. Keys never leave the backend. */
export class ModelManager {
  constructor(private readonly store: Store) {}

  statuses(): ProviderStatus[] {
    const settings = this.store.getSettings();
    return PROVIDER_IDS.map((id) => ({
      ...PROVIDERS[id],
      ...this.store.credentialInfo(id),
      keyHint: this.store.credentialInfo(id).hint,
      config: settings.ai.providers[id],
    }));
  }

  activeId(): ProviderId {
    return activeProviderId(this.store.getSettings());
  }

  resolve(id: ProviderId = this.activeId(), override?: Partial<ProviderConfig>): ResolvedProvider {
    const info = PROVIDERS[id];
    const saved = this.store.getSettings().ai.providers[id];
    const config: ProviderConfig = {
      baseUrl: override?.baseUrl || saved.baseUrl,
      model: override?.model || saved.model,
    };
    const apiKey = this.store.getCredential(id);
    if (info.requiresKey && !apiKey) {
      throw new ProviderError(`No API key saved for ${info.label}. Add it in Models → ${info.label}.`, undefined, 'auth');
    }
    return { id, info, config, provider: createProvider(info.protocol, { baseUrl: config.baseUrl, apiKey, label: shortLabel(info) }) };
  }

  async test(id: ProviderId, override?: Partial<ProviderConfig>): Promise<ConnectionTestResult> {
    try {
      const r = this.resolve(id, override);
      return await r.provider.test(r.config.model);
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  }

  async listModels(id: ProviderId): Promise<string[]> {
    return this.resolve(id).provider.listModels(AbortSignal.timeout(20_000));
  }
}

function shortLabel(info: ProviderInfo): string {
  return info.label.replace(/\s*\(.*\)\s*$/, '');
}
