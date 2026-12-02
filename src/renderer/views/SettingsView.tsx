import { useEffect, useState } from 'react';
import { CODING_LANGUAGES } from '../../shared/types';
import type { CodingLanguage } from '../../shared/types';
import { DEFAULT_STT_MODELS, PROVIDERS, PROVIDER_IDS } from '../../shared/providers';
import { MicCapture } from '../audio/capture';
import { Button, Card, Chip, Field, Icon, Segmented, Toggle, inputCls } from '../components/ui';
import { controller, useApp } from '../core/controller';

export function SettingsView() {
  const s = useApp((st) => st.settings);
  const boot = useApp((st) => st.boot);
  const win = useApp((st) => st.win);
  const theme = useApp((st) => st.theme);
  const providers = useApp((st) => st.providers);
  const [devices, setDevices] = useState<{ id: string; label: string }[]>([]);
  const [confirmWipe, setConfirmWipe] = useState(false);

  const refreshDevices = async () => setDevices(await MicCapture.listInputs());
  useEffect(() => {
    void refreshDevices();
  }, []);

  if (!s) return null;
  const upd = (patch: unknown) => void controller.updateSettings(patch);
  const sttProviders = PROVIDER_IDS.filter((id) => PROVIDERS[id].supportsStt);

  return (
    <div className="mx-auto grid max-w-3xl gap-4 p-4">
      <Card title="Answers">
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Field label="Default length">
            <Segmented
              label="Default answer length"
              value={s.answer.format}
              options={[
                { value: 'short', label: 'Short' },
                { value: 'normal', label: 'Normal' },
                { value: 'detailed', label: 'Detailed' },
              ]}
              onChange={(format) => upd({ answer: { format } })}
            />
          </Field>
          <Field label="Answer language">
            <Segmented
              label="Answer language"
              value={s.answer.language}
              options={[
                { value: 'auto', label: 'Match question' },
                { value: 'en', label: 'English' },
                { value: 'hi', label: 'हिन्दी' },
              ]}
              onChange={(language) => upd({ answer: { language } })}
            />
          </Field>
          <Field label="Conversation context" htmlFor="ctx" hint="How many previous questions & answers the AI remembers in a session.">
            <input id="ctx" type="number" min={0} max={12} defaultValue={s.answer.contextTurns} onBlur={(e) => upd({ answer: { contextTurns: Number(e.target.value) } })} className={inputCls} />
          </Field>
          <Field label="Default coding language" htmlFor="dcl" hint="Used when a spoken coding question doesn’t name a language.">
            <select id="dcl" value={s.answer.defaultCodingLanguage} onChange={(e) => upd({ answer: { defaultCodingLanguage: e.target.value as CodingLanguage } })} className={inputCls}>
              {CODING_LANGUAGES.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </Field>
        </div>
        <Toggle checked={s.answer.autoAnswer} onChange={(autoAnswer) => upd({ answer: { autoAnswer } })} label="Answer detected questions automatically" hint="Off: detected questions wait for you to press “Answer”." />
        <Toggle checked={s.answer.autoInterrupt} onChange={(autoInterrupt) => upd({ answer: { autoInterrupt } })} label="Interrupt the running answer when a new question arrives" />
        <Toggle checked={s.answer.useResume} onChange={(useResume) => upd({ answer: { useResume } })} label="Personalise with my resume" />
      </Card>

      <Card title="Speech recognition (Whisper)">
        <Field label="Engine">
          <Segmented
            label="Speech engine"
            value={s.speech.engine}
            options={[
              { value: 'local-whisper', label: 'Local Whisper (private)' },
              { value: 'cloud-whisper', label: 'Cloud / self-hosted' },
            ]}
            onChange={(engine) => upd({ speech: { engine } })}
          />
        </Field>
        {s.speech.engine === 'local-whisper' ? (
          <Field label="Whisper model" htmlFor="wm" hint="Downloaded once on first use, then fully offline. Bigger = more accurate (especially Hindi) but slower.">
            <select id="wm" value={s.speech.whisperModel} onChange={(e) => upd({ speech: { whisperModel: e.target.value } })} className={inputCls}>
              <option value="tiny">Tiny — fastest (~40 MB)</option>
              <option value="base">Base — balanced (~75 MB, recommended)</option>
              <option value="small">Small — most accurate (~250 MB)</option>
            </select>
          </Field>
        ) : (
          <div className="grid gap-x-4 sm:grid-cols-2">
            <Field label="Provider" htmlFor="sp" hint="Uses the key and endpoint saved in AI models. Speech clips are uploaded to this provider.">
              <select
                id="sp"
                value={s.speech.cloudProviderId}
                onChange={(e) => {
                  const id = e.target.value as keyof typeof DEFAULT_STT_MODELS;
                  upd({ speech: { cloudProviderId: id, cloudModel: DEFAULT_STT_MODELS[id] ?? 'whisper-1' } });
                }}
                className={inputCls}
              >
                {sttProviders.map((id) => (
                  <option key={id} value={id}>
                    {PROVIDERS[id].label}
                    {providers.find((p) => p.id === id)?.hasKey ? ' ✓' : ''}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Transcription model" htmlFor="sm">
              <input id="sm" defaultValue={s.speech.cloudModel} onBlur={(e) => upd({ speech: { cloudModel: e.target.value } })} className={inputCls} />
            </Field>
          </div>
        )}
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Field label="Spoken language">
            <Segmented
              label="Spoken language"
              value={s.speech.language}
              options={[
                { value: 'auto', label: 'Auto-detect' },
                { value: 'en', label: 'English' },
                { value: 'hi', label: 'हिन्दी' },
              ]}
              onChange={(language) => upd({ speech: { language } })}
            />
          </Field>
          <Field label={`Pause before a question is considered finished: ${s.speech.silenceMs} ms`} htmlFor="sil">
            <input id="sil" type="range" min={400} max={2500} step={100} value={s.speech.silenceMs} onChange={(e) => upd({ speech: { silenceMs: Number(e.target.value) } })} className="no-drag w-full" />
          </Field>
        </div>
        <Field label="Microphone" htmlFor="mic" hint="Choose a virtual or loopback input here if you want to transcribe audio played by another app. Names appear after microphone permission is granted.">
          <div className="flex gap-2">
            <select id="mic" value={s.speech.inputDeviceId} onChange={(e) => upd({ speech: { inputDeviceId: e.target.value } })} className={inputCls}>
              <option value="">System default</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
            <Button variant="ghost" icon="refresh" onClick={() => void refreshDevices()} aria-label="Refresh microphone list" />
          </div>
        </Field>
      </Card>

      <Card title="Window">
        <Field label={`Compact panel opacity: ${Math.round(win.opacity * 100)}%`} htmlFor="op">
          <input id="op" type="range" min={0.5} max={1} step={0.05} value={win.opacity} onChange={(e) => void controller.setOpacity(Number(e.target.value))} className="no-drag w-full" />
        </Field>
        <Toggle checked={win.alwaysOnTop} onChange={(on) => void controller.setAlwaysOnTop(on)} label="Compact panel floats above other windows" />
        <Field label="Theme">
          <Segmented label="Theme" value={theme} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }]} onChange={(t) => controller.applyTheme(t)} />
        </Field>
        <p className="mt-1 flex items-start gap-1.5 text-xs text-muted">
          <Icon name="alert" size={13} className="mt-0.5 shrink-0" />
          The InterviewAI window is always visible to screen sharing and screen recording. It never tries to hide from, bypass, or interfere with interview or proctoring software.
        </p>
      </Card>

      <Card title="Privacy & data">
        <Toggle checked={s.privacy.storeHistory} onChange={(storeHistory) => upd({ privacy: { storeHistory } })} label="Save answer history" hint="Off: answers still work, but nothing is written to disk." />
        <Toggle checked={s.privacy.micConsentAccepted} onChange={(on) => (on ? upd({ privacy: { micConsentAccepted: true } }) : void controller.revokeConsent())} label="Microphone consent given" hint="Turn off to be asked again before the next recording." />
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          {confirmWipe ? (
            <>
              <span className="text-xs text-danger">Delete all history, resumes and saved API keys?</span>
              <Button variant="danger" icon="trash" onClick={() => (void controller.clearAllData(), setConfirmWipe(false))}>
                Yes, delete everything
              </Button>
              <Button variant="ghost" onClick={() => setConfirmWipe(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <Button variant="danger" icon="trash" onClick={() => setConfirmWipe(true)}>
              Delete all my data
            </Button>
          )}
        </div>
      </Card>

      <Card title="About">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
          <dt className="text-muted">Version</dt>
          <dd>{boot?.version}</dd>
          <dt className="text-muted">Encryption key</dt>
          <dd>
            {boot?.encryption === 'os-keychain' ? <Chip tone="ok"><Icon name="lock" size={11} /> protected by your OS keychain</Chip> : <Chip tone="warn">stored in a private key file (no OS keychain available)</Chip>}
          </dd>
          <dt className="text-muted">Data folder</dt>
          <dd className="selectable break-all font-mono">{boot?.dataDir}</dd>
        </dl>
        <Button className="mt-3" size="sm" onClick={() => void window.desktop.openDataDir()}>
          Open data folder
        </Button>
      </Card>
    </div>
  );
}
