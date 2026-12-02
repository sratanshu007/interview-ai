import { useApp } from '../core/controller';
import { Chip, Icon, cx } from './ui';

/** Always-visible capture indicator. Red + pulsing whenever the microphone is open. */
export function MicIndicator({ compact = false }: { compact?: boolean }) {
  const mic = useApp((s) => s.mic);
  const speaking = useApp((s) => s.speaking);
  const err = useApp((s) => s.micError);
  const listening = mic === 'listening';
  const label =
    mic === 'listening' ? (speaking ? 'Mic on · hearing speech' : 'Mic on · listening') : mic === 'starting' ? 'Starting microphone…' : mic === 'error' ? 'Mic error' : 'Mic off';
  return (
    <div
      role="status"
      aria-label={label}
      title={err ?? label}
      className={cx(
        'no-drag inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium',
        listening ? 'border-danger/50 bg-danger/10 text-danger' : mic === 'error' ? 'border-warn/50 bg-warn/10 text-warn' : 'border-line bg-surface2 text-muted',
      )}
    >
      <span className={cx('h-2.5 w-2.5 rounded-full', listening ? 'rec-dot bg-danger' : mic === 'starting' ? 'bg-warn' : mic === 'error' ? 'bg-warn' : 'bg-muted/50')} />
      {listening && <span className="font-bold tracking-wider">REC</span>}
      {!compact && <span>{label}</span>}
    </div>
  );
}

export function LevelMeter() {
  const level = useApp((s) => s.level);
  const mic = useApp((s) => s.mic);
  const speaking = useApp((s) => s.speaking);
  const pct = mic === 'listening' ? Math.min(100, Math.round(Math.sqrt(level) * 160)) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface3" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <div className={cx('h-full rounded-full transition-[width] duration-100', speaking ? 'bg-ok' : 'bg-accent')} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** What the AI pipeline is doing right now: transcribing / thinking / generating / idle. */
export function AiStatus() {
  const cards = useApp((s) => s.cards);
  const transcribing = useApp((s) => s.transcribing);
  const stt = useApp((s) => s.stt);
  const connection = useApp((s) => s.connection);
  const settings = useApp((s) => s.settings);
  const providers = useApp((s) => s.providers);

  const streaming = cards.find((c) => c.status === 'streaming' && c.text.length > 0);
  const waiting = cards.find((c) => c.status === 'queued' || (c.status === 'streaming' && c.text.length === 0));
  const active = settings ? providers.find((p) => p.id === (settings.ai.mode === 'local' ? settings.ai.localProviderId : settings.ai.cloudProviderId)) : null;

  let text = 'AI ready';
  let tone: 'ok' | 'warn' | 'accent' | 'danger' | 'neutral' = 'ok';
  let busy = false;
  if (connection !== 'open') (text = connection === 'connecting' ? 'Connecting…' : 'Reconnecting…'), (tone = 'warn');
  else if (stt.phase === 'loading') (text = stt.message || 'Loading speech model…'), (tone = 'warn'), (busy = true);
  else if (streaming) (text = 'Generating answer'), (tone = 'accent'), (busy = true);
  else if (waiting) (text = 'Thinking…'), (tone = 'accent'), (busy = true);
  else if (transcribing > 0) (text = 'Transcribing speech'), (tone = 'accent'), (busy = true);

  return (
    <div role="status" aria-live="polite" className="flex items-center gap-1.5">
      <Chip tone={tone}>
        {busy ? <span className="h-2 w-2 animate-pulse rounded-full bg-current" /> : <Icon name="sparkle" size={11} />}
        {text}
      </Chip>
      {active && (
        <Chip className="hidden min-[520px]:inline-flex" tone="neutral" >
          {active.location === 'local' ? 'Local' : 'Cloud'} · {active.config.model}
        </Chip>
      )}
    </div>
  );
}

/** Screen-reader-only live region for events that are otherwise purely visual. */
export function Announcer() {
  const msg = useApp((s) => s.announce);
  return (
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {msg}
    </div>
  );
}
