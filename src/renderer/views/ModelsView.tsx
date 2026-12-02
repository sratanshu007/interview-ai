import { useState } from 'react';
import { CLOUD_PROVIDER_IDS, LOCAL_PROVIDER_IDS } from '../../shared/providers';
import type { AnswerFormat, ConnectionTestResult, ProviderId, ProviderStatus } from '../../shared/types';
import { Button, Card, Chip, Field, Icon, Segmented, cx, inputCls } from '../components/ui';
import { controller, useApp } from '../core/controller';

function ProviderCard({ p, selected }: { p: ProviderStatus; selected: boolean }) {
  const [baseUrl, setBaseUrl] = useState(p.config.baseUrl);
  const [model, setModel] = useState(p.config.model);
  const [key, setKey] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [test, setTest] = useState<ConnectionTestResult | null>(null);
  const [busy, setBusy] = useState<'test' | 'models' | 'save' | null>(null);
  const dirty = baseUrl.trim().replace(/\/+$/, '') !== p.config.baseUrl || model.trim() !== p.config.model;
  const slot = p.location === 'local' ? 'localProviderId' : 'cloudProviderId';
  const listId = `models-${p.id}`;

  const saveConfig = async () => {
    setBusy('save');
    await controller.updateSettings({ ai: { providers: { [p.id]: { baseUrl: baseUrl.trim(), model: model.trim() } } } });
    setBusy(null);
  };

  return (
    <Card className={cx(selected && 'border-accent/60 ring-1 ring-accent/30')}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{p.label}</h3>
        {selected && <Chip tone="ok"><Icon name="check" size={11} /> In use</Chip>}
        {p.requiresKey && (p.hasKey ? <Chip tone="ok"><Icon name="lock" size={11} /> key saved {p.keyHint}</Chip> : <Chip tone="warn">key needed</Chip>)}
        <div className="ml-auto">
          {!selected && (
            <Button size="sm" variant="primary" onClick={() => void controller.updateSettings({ ai: { [slot]: p.id } })}>
              Use this provider
            </Button>
          )}
        </div>
      </div>

      {p.id === 'ollama' && (
        <p className="mb-2 rounded-lg bg-surface2 p-2.5 text-xs text-muted">
          Install <span className="font-mono">ollama</span> from ollama.com, then run <span className="font-mono">ollama pull {p.defaultModel}</span>. Everything stays on your computer.
        </p>
      )}

      <div className="grid gap-x-3 sm:grid-cols-2">
        <Field label="Endpoint URL" htmlFor={`url-${p.id}`}>
          <input id={`url-${p.id}`} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className={cx(inputCls, 'font-mono text-xs')} spellCheck={false} />
        </Field>
        <Field label="Model" htmlFor={`model-${p.id}`}>
          <input id={`model-${p.id}`} list={listId} value={model} onChange={(e) => setModel(e.target.value)} className={cx(inputCls, 'font-mono text-xs')} spellCheck={false} />
          <datalist id={listId}>
            {models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </Field>
      </div>

      {p.requiresKey && (
        <Field label="API key" htmlFor={`key-${p.id}`} hint="Encrypted with your OS keychain-protected key. It is never shown again, never logged, and never sent to the UI.">
          <div className="flex gap-2">
            <input
              id={`key-${p.id}`}
              type="password"
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={p.hasKey ? 'Replace saved key…' : 'Paste your API key'}
              className={cx(inputCls, 'font-mono text-xs')}
            />
            <Button
              variant="secondary"
              disabled={key.trim().length < 8}
              onClick={async () => {
                if (await controller.saveKey(p.id, key)) setKey('');
              }}
            >
              Save key
            </Button>
            {p.hasKey && (
              <Button variant="ghost" icon="trash" aria-label={`Remove ${p.label} key`} onClick={() => void controller.deleteKey(p.id)}>
                Remove
              </Button>
            )}
          </div>
        </Field>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          icon="live"
          disabled={busy !== null}
          onClick={async () => {
            setBusy('test');
            setTest(null);
            const r = await controller.testProvider(p.id, { baseUrl: baseUrl.trim(), model: model.trim() });
            setTest(r);
            if (r.models?.length) setModels(r.models);
            setBusy(null);
          }}
        >
          {busy === 'test' ? 'Testing…' : 'Test connection'}
        </Button>
        <Button
          icon="refresh"
          variant="ghost"
          disabled={busy !== null}
          onClick={async () => {
            setBusy('models');
            if (dirty) await saveConfig();
            setModels(await controller.listModels(p.id));
            setBusy(null);
          }}
        >
          Load models
        </Button>
        {dirty && (
          <Button variant="primary" disabled={busy !== null} onClick={() => void saveConfig()}>
            Save changes
          </Button>
        )}
      </div>

      {test && (
        <div role="status" className={cx('mt-3 flex items-start gap-2 rounded-lg border p-2.5 text-xs', test.ok ? 'border-ok/40 bg-ok/10 text-ok' : 'border-danger/40 bg-danger/10 text-danger')}>
          <Icon name={test.ok ? 'check' : 'alert'} className="mt-0.5 shrink-0" />
          <span className="selectable">{test.message}</span>
        </div>
      )}
    </Card>
  );
}

const FORMAT_LABEL: Record<AnswerFormat, string> = { short: 'Short', normal: 'Normal', detailed: 'Detailed' };

export function ModelsView() {
  const settings = useApp((s) => s.settings);
  const providers = useApp((s) => s.providers);
  if (!settings) return null;
  const mode = settings.ai.mode;
  const ids: ProviderId[] = mode === 'local' ? LOCAL_PROVIDER_IDS : CLOUD_PROVIDER_IDS;
  const activeId = mode === 'local' ? settings.ai.localProviderId : settings.ai.cloudProviderId;

  return (
    <div className="mx-auto grid max-w-4xl gap-4 p-4">
      <Card title="Where answers are generated">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="AI location"
            value={mode}
            options={[
              { value: 'local', label: 'Local (private)' },
              { value: 'cloud', label: 'Cloud' },
            ]}
            onChange={(m) => void controller.updateSettings({ ai: { mode: m } })}
          />
          <p className="min-w-0 flex-1 text-xs text-muted">
            {mode === 'local' ? 'Questions are answered by a model running on your machine (Ollama / LM Studio). No question text leaves your computer.' : 'Detected questions and resume context are sent to the selected cloud provider to generate answers.'}
          </p>
        </div>
      </Card>

      <div className="grid gap-3">
        {providers
          .filter((p) => ids.includes(p.id))
          .map((p) => (
            <ProviderCard key={`${p.id}:${p.config.baseUrl}:${p.config.model}`} p={p} selected={p.id === activeId} />
          ))}
      </div>

      <Card title="Generation settings">
        <Field label={`Temperature: ${settings.ai.temperature.toFixed(2)}`} htmlFor="temp" hint="Lower = precise and consistent. Higher = more varied wording. 0.3–0.5 works well for interviews.">
          <input
            id="temp"
            type="range"
            min={0}
            max={1.5}
            step={0.05}
            value={settings.ai.temperature}
            onChange={(e) => void controller.updateSettings({ ai: { temperature: Number(e.target.value) } })}
            className="no-drag w-full"
          />
        </Field>
        <div className="mt-2 grid gap-3 sm:grid-cols-3">
          {(['short', 'normal', 'detailed'] as AnswerFormat[]).map((f) => (
            <Field key={f} label={`${FORMAT_LABEL[f]} answer — max tokens`} htmlFor={`mt-${f}`}>
              <input
                id={`mt-${f}`}
                type="number"
                min={64}
                max={8000}
                step={20}
                defaultValue={settings.ai.maxTokens[f]}
                onBlur={(e) => void controller.updateSettings({ ai: { maxTokens: { [f]: Number(e.target.value) } } })}
                className={inputCls}
              />
            </Field>
          ))}
        </div>
        <p className="mt-1 text-xs text-muted">Response-length limits cap how much the model may write per answer format (about 0.75 words per token).</p>
      </Card>
    </div>
  );
}
