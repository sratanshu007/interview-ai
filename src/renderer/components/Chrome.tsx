import { controller, useApp } from '../core/controller';
import type { View } from '../core/controller';
import { Button, Icon, IconButton, Modal, cx } from './ui';
import { AiStatus, MicIndicator } from './Status';

export function TitleBar() {
  const win = useApp((s) => s.win);
  const theme = useApp((s) => s.theme);
  const compact = win.mode === 'compact';
  return (
    <header className="drag flex h-12 shrink-0 items-center gap-2 border-b border-line bg-surface px-3">
      <div className="flex items-center gap-2">
        <div className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-on-accent" aria-hidden="true">
          <Icon name="live" size={16} />
        </div>
        {!compact && <span className="text-sm font-semibold tracking-tight">InterviewAI</span>}
      </div>
      <MicIndicator compact={compact} />
      <div className="ml-1 hidden min-w-0 min-[400px]:block">
        <AiStatus />
      </div>
      <div className="ml-auto flex items-center">
        <IconButton icon={theme === 'dark' ? 'sun' : 'moon'} label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} onClick={() => controller.applyTheme(theme === 'dark' ? 'light' : 'dark')} />
        {compact && <IconButton icon="pin" label={win.alwaysOnTop ? 'Unpin: stop floating above other windows' : 'Pin: keep above other windows'} active={win.alwaysOnTop} onClick={() => void controller.setAlwaysOnTop(!win.alwaysOnTop)} />}
        <IconButton icon={compact ? 'expand' : 'collapse'} label={compact ? 'Open full dashboard' : 'Back to compact panel'} onClick={() => void controller.setWindowMode(compact ? 'expanded' : 'compact')} />
        <IconButton icon="minus" label="Minimize" onClick={() => void window.desktop.window.minimize()} />
        <IconButton icon="x" label="Close InterviewAI" onClick={() => void window.desktop.window.close()} className="hover:!bg-danger/20 hover:!text-danger" />
      </div>
    </header>
  );
}

const NAV: { view: View; label: string; icon: Parameters<typeof Icon>[0]['name'] }[] = [
  { view: 'live', label: 'Live interview', icon: 'live' },
  { view: 'coding', label: 'Coding', icon: 'code' },
  { view: 'history', label: 'History', icon: 'history' },
  { view: 'resume', label: 'Resume', icon: 'user' },
  { view: 'models', label: 'AI models', icon: 'cpu' },
  { view: 'settings', label: 'Settings', icon: 'gear' },
];

export function Sidebar() {
  const view = useApp((s) => s.view);
  return (
    <nav aria-label="Main" className="flex w-52 shrink-0 flex-col gap-1 border-r border-line bg-surface p-2.5">
      {NAV.map((n) => (
        <button
          key={n.view}
          type="button"
          onClick={() => controller.setView(n.view)}
          aria-current={view === n.view ? 'page' : undefined}
          className={cx(
            'no-drag flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors',
            view === n.view ? 'bg-accent-soft font-semibold text-accent' : 'text-muted hover:bg-surface2 hover:text-fg',
          )}
        >
          <Icon name={n.icon} />
          {n.label}
        </button>
      ))}
      <div className="mt-auto rounded-lg border border-line bg-surface2 p-2.5 text-[11px] leading-snug text-muted">
        <Icon name="lock" size={12} className="mr-1 inline" />
        Audio is processed in memory and never saved. History and keys are encrypted on this device.
      </div>
    </nav>
  );
}

export function ConsentDialog() {
  const open = useApp((s) => s.consentOpen);
  const settings = useApp((s) => s.settings);
  if (!open || !settings) return null;
  const cloud = settings.speech.engine === 'cloud-whisper';
  return (
    <Modal title="Allow microphone access?" onClose={() => controller.declineConsent()}>
      <div className="space-y-3 text-sm text-muted">
        <p>
          InterviewAI will listen through your microphone <strong className="text-fg">only while you press “Start listening”</strong>. A red <strong className="text-danger">REC</strong> indicator stays visible whenever the mic is open.
        </p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>Audio is converted to text in memory and is <strong className="text-fg">never saved to disk</strong>.</li>
          {cloud ? (
            <li>Your current setting sends short speech clips to <strong className="text-fg">{settings.speech.cloudProviderId}</strong> for transcription. Switch to local Whisper in Settings to keep audio on this device.</li>
          ) : (
            <li>Transcription runs locally with Whisper — audio does not leave this computer.</li>
          )}
          <li>Detected questions are sent to your selected AI model ({settings.ai.mode === 'local' ? 'local' : 'cloud'}) to write an answer.</li>
        </ul>
        <p className="rounded-lg border border-warn/40 bg-warn/10 p-2.5 text-xs text-warn">
          Use InterviewAI only where AI assistance is allowed — practice, mock interviews, and interviews whose rules permit it. You are responsible for following the rules of the interviewer or platform and for informing others where recording or transcription laws require it.
        </p>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => controller.declineConsent()}>
          Not now
        </Button>
        <Button variant="primary" icon="mic" data-autofocus onClick={() => controller.acceptConsent()}>
          Allow & start
        </Button>
      </div>
    </Modal>
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-3 left-3 right-3 z-[60] flex flex-col items-center gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.kind === 'error' ? 'alert' : 'status'}
          className={cx(
            'rise pointer-events-auto flex max-w-lg items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[13px] shadow-xl backdrop-blur',
            t.kind === 'error' ? 'border-danger/50 bg-surface text-danger' : t.kind === 'success' ? 'border-ok/50 bg-surface text-ok' : 'border-line bg-surface text-fg',
          )}
        >
          <Icon name={t.kind === 'error' ? 'alert' : 'check'} className="mt-0.5 shrink-0" />
          <span className="selectable text-fg">{t.message}</span>
          <button type="button" aria-label="Dismiss" onClick={() => controller.dismissToast(t.id)} className="no-drag ml-1 text-muted hover:text-fg">
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
