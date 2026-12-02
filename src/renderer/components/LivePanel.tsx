import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { controller, useApp } from '../core/controller';
import { AnswerCardView } from './AnswerCardView';
import { LevelMeter, MicIndicator } from './Status';
import { Button, Chip, EmptyState, Icon, Segmented, cx, inputCls } from './ui';
import type { AnswerFormat } from '../../shared/types';

const FORMATS: { value: AnswerFormat; label: string }[] = [
  { value: 'short', label: 'Short' },
  { value: 'normal', label: 'Normal' },
  { value: 'detailed', label: 'Detailed' },
];

function ListenControls() {
  const mic = useApp((s) => s.mic);
  const settings = useApp((s) => s.settings);
  const stt = useApp((s) => s.stt);
  const listening = mic === 'listening';
  const starting = mic === 'starting';
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <Button
          variant={listening ? 'danger' : 'primary'}
          icon={listening ? 'stop' : 'mic'}
          onClick={() => void controller.toggleListening()}
          disabled={starting && stt.phase !== 'loading'}
          className="flex-1"
          aria-keyshortcuts="Control+L Meta+L"
        >
          {listening ? 'Stop listening' : starting ? 'Starting… (click to cancel)' : 'Start listening'}
        </Button>
        <Segmented
          label="Answer length"
          value={settings?.answer.format ?? 'normal'}
          options={FORMATS}
          onChange={(format) => void controller.updateSettings({ answer: { format } })}
        />
      </div>
      <LevelMeter />
      {stt.phase === 'loading' && (
        <div className="rounded-lg border border-line bg-surface2 p-2.5 text-xs text-muted" role="status">
          <div className="mb-1.5 flex justify-between">
            <span>{stt.message || 'Loading speech model…'}</span>
            <span>{Math.round(stt.progress * 100)}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface3">
            <div className="h-full bg-accent transition-all" style={{ width: `${Math.round(stt.progress * 100)}%` }} />
          </div>
          <p className="mt-1.5">First start downloads the Whisper model once (needs internet); afterwards it works offline.</p>
        </div>
      )}
    </div>
  );
}

function Transcript() {
  const lines = useApp((s) => s.transcript);
  const transcribing = useApp((s) => s.transcribing);
  const speaking = useApp((s) => s.speaking);
  const mic = useApp((s) => s.mic);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => endRef.current?.scrollIntoView({ block: 'end' }), [lines.length, transcribing]);

  return (
    <section aria-label="Live transcript" className="flex min-h-0 flex-col rounded-xl border border-line bg-surface">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Live transcript</h2>
        {lines.length > 0 && (
          <button type="button" onClick={() => controller.clearTranscript()} className="no-drag text-xs text-muted hover:text-fg">
            Clear
          </button>
        )}
      </div>
      <div className="selectable max-h-40 min-h-[4.5rem] flex-1 space-y-1.5 overflow-y-auto px-3 py-2" aria-live="off">
        {lines.length === 0 && mic !== 'listening' && <p className="text-xs text-muted">Start listening to see what the interviewer says, transcribed live. Or type a question below.</p>}
        {lines.length === 0 && mic === 'listening' && <p className="text-xs text-muted">Listening… ask a question out loud.</p>}
        {lines.map((l) => (
          <p key={l.id} className={cx('text-[13px]', l.kind === 'question' ? 'font-medium text-fg' : l.kind === 'typed' ? 'text-accent' : 'text-muted')}>
            {l.kind === 'question' && <Icon name="sparkle" size={12} className="mr-1 inline text-accent" />}
            {l.text}
          </p>
        ))}
        {(speaking || transcribing > 0) && <p className="text-xs italic text-muted">{transcribing > 0 ? 'Transcribing…' : 'Hearing speech…'}</p>}
        <div ref={endRef} />
      </div>
    </section>
  );
}

function PendingQuestions() {
  const pending = useApp((s) => s.pending);
  if (pending.length === 0) return null;
  return (
    <section aria-label="Detected questions" className="space-y-1.5">
      {pending.map((p) => (
        <div key={p.id} className="rise flex items-start gap-2 rounded-lg border border-accent/30 bg-accent-soft p-2.5">
          <Icon name="sparkle" className="mt-0.5 shrink-0 text-accent" />
          <p className="selectable min-w-0 flex-1 text-[13px] text-fg">{p.text}</p>
          <Button size="sm" variant="primary" onClick={() => controller.answerPending(p.id)}>
            Answer
          </Button>
          <button type="button" aria-label="Dismiss question" onClick={() => controller.dismissPending(p.id)} className="no-drag text-muted hover:text-fg">
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
    </section>
  );
}

export function AskBox() {
  const [text, setText] = useState('');
  const connection = useApp((s) => s.connection);
  const ref = useRef<HTMLTextAreaElement>(null);
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim()) return;
    if (controller.ask(text, { origin: 'typed' })) setText('');
  };
  return (
    <form onSubmit={submit} className="flex items-end gap-2">
      <label htmlFor="ask-input" className="sr-only">
        Type an interview question
      </label>
      <textarea
        id="ask-input"
        ref={ref}
        value={text}
        rows={2}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || !e.shiftKey)) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder="Type a question (English or हिन्दी) — Enter to ask"
        className={cx(inputCls, 'resize-none')}
      />
      <Button type="submit" variant="primary" icon="send" disabled={!text.trim() || connection !== 'open'} aria-label="Ask">
        Ask
      </Button>
    </form>
  );
}

export function Answers({ compact }: { compact: boolean }) {
  const cards = useApp((s) => s.cards);
  const live = useMemo(() => cards.filter((c) => c.kind === 'interview'), [cards]);
  if (live.length === 0)
    return (
      <EmptyState icon="live" title="Answers appear here">
        Detected questions are classified, answered from your resume context and streamed in as they are written. Use Ctrl/⌘+L to start or stop listening.
      </EmptyState>
    );
  return (
    <div className="space-y-3" aria-label="Answers">
      {live.map((c, i) => (
        <AnswerCardView key={c.id} card={c} defaultOpen={i === 0} compact={compact} />
      ))}
    </div>
  );
}

function SessionBar() {
  const cards = useApp((s) => s.cards);
  const settings = useApp((s) => s.settings);
  const resumes = useApp((s) => s.resumes);
  const active = resumes.find((r) => r.active);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {active ? (
        <Chip tone={settings?.answer.useResume ? 'ok' : 'neutral'}>
          <Icon name="user" size={11} /> {settings?.answer.useResume ? 'Resume in use' : 'Resume off'}: {active.fileName}
        </Chip>
      ) : (
        <Chip tone="warn" >No resume uploaded</Chip>
      )}
      {cards.some((c) => c.kind === 'interview') && (
        <button type="button" onClick={() => void controller.newSession()} className="no-drag ml-auto text-xs text-muted hover:text-fg">
          New session
        </button>
      )}
    </div>
  );
}

export function LivePanel({ layout }: { layout: 'compact' | 'wide' }) {
  const compact = layout === 'compact';
  if (compact) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
        <ListenControls />
        <Transcript />
        <PendingQuestions />
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <Answers compact />
        </div>
        <SessionBar />
        <AskBox />
      </div>
    );
  }
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(320px,380px)_1fr] gap-4 p-4">
      <div className="flex min-h-0 flex-col gap-3">
        <div className="rounded-xl border border-line bg-surface p-3">
          <div className="mb-2.5 flex items-center justify-between">
            <MicIndicator />
          </div>
          <ListenControls />
        </div>
        <Transcript />
        <PendingQuestions />
        <div className="mt-auto space-y-2">
          <SessionBar />
          <AskBox />
        </div>
      </div>
      <div className="min-h-0 overflow-y-auto pr-1">
        <Answers compact={false} />
      </div>
    </div>
  );
}
