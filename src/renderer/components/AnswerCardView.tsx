import { useMemo, useState } from 'react';
import { parseAnswer } from '../../shared/answerSections';
import type { SectionKey } from '../../shared/answerSections';
import { CATEGORY_LABELS } from '../../shared/types';
import type { AnswerFormat } from '../../shared/types';
import { controller } from '../core/controller';
import type { AnswerCard } from '../core/controller';
import { CopyButton, Prose } from './Prose';
import { Button, Chip, Icon, IconButton, Segmented, cx } from './ui';

const SECTION_TITLES: Partial<Record<SectionKey, string>> = {
  explanation: 'Explanation',
  example: 'Practical example',
  technical: 'Technical details',
  problem: 'Problem',
  algorithm: 'Algorithm',
  edge_cases: 'Edge cases',
  alternatives: 'Alternative approaches',
};

const FORMATS: { value: AnswerFormat; label: string }[] = [
  { value: 'short', label: 'Short' },
  { value: 'normal', label: 'Normal' },
  { value: 'detailed', label: 'Detailed' },
];

function Skeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      <div className="shimmer h-3.5 w-11/12 rounded" />
      <div className="shimmer h-3.5 w-9/12 rounded" />
      <div className="shimmer h-3.5 w-10/12 rounded" />
    </div>
  );
}

function Section({ title, children, accent }: { title: string; children: React.ReactNode; accent?: boolean }) {
  return (
    <div className={cx('rounded-lg px-3 py-2.5', accent ? 'border border-accent/25 bg-accent-soft' : 'bg-surface2')}>
      <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">{title}</h4>
      <div className="selectable text-[13px] text-fg">{children}</div>
    </div>
  );
}

export function AnswerBody({ card, onFollowup }: { card: Pick<AnswerCard, 'text' | 'status' | 'kind'>; onFollowup?: (q: string) => void }) {
  const streaming = card.status === 'streaming';
  const parsed = useMemo(() => parseAnswer(card.text, streaming), [card.text, streaming]);
  const s = parsed.sections;
  const nothingYet = parsed.order.length === 0;

  if (nothingYet) return card.status === 'queued' || streaming ? <Skeleton /> : null;

  const lastKey = parsed.order[parsed.order.length - 1];
  const caretOn = (k: SectionKey) => streaming && lastKey === k;

  // Fixed reading order regardless of the order the model wrote the sections in.
  const ORDER: SectionKey[] = ['answer', 'problem', 'explanation', 'algorithm', 'code', 'time', 'example', 'technical', 'edge_cases', 'alternatives'];
  const present = ORDER.filter((k) => s[k] !== undefined);

  const render = (k: SectionKey): React.ReactNode => {
    const text = s[k] ?? '';
    if (k === 'answer')
      return (
        <div key={k} className="selectable text-[15px] leading-relaxed text-fg">
          <Prose text={text} streaming={caretOn(k)} />
        </div>
      );
    if (k === 'code')
      return (
        <div key={k} className="selectable">
          <Prose text={text} streaming={caretOn(k)} />
        </div>
      );
    if (k === 'time' || k === 'space') return null; // rendered together below
    return (
      <Section key={k} title={SECTION_TITLES[k] ?? k} accent={k === 'technical'}>
        <Prose text={text} streaming={caretOn(k)} />
      </Section>
    );
  };

  const complexity = (
    <div key="complexity" className="grid grid-cols-2 gap-2">
      {s.time !== undefined && (
        <Section title="Time complexity">
          <Prose text={s.time} streaming={caretOn('time')} />
        </Section>
      )}
      {s.space !== undefined && (
        <Section title="Space complexity">
          <Prose text={s.space} streaming={caretOn('space')} />
        </Section>
      )}
    </div>
  );

  return (
    <div className="space-y-2.5">
      {present.map((k) => (k === 'time' ? complexity : render(k)))}
      {s.time === undefined && s.space !== undefined && complexity}
      {parsed.followups.length > 0 && (
        <div>
          <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">Likely follow-up questions</h4>
          <ul className="flex flex-col gap-1.5">
            {parsed.followups.map((f, i) => (
              <li key={i}>
                <button
                  type="button"
                  disabled={!onFollowup || streaming}
                  onClick={() => onFollowup?.(f)}
                  className="no-drag group flex w-full items-start gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-left text-[13px] text-fg transition-colors hover:border-accent/50 hover:bg-accent-soft disabled:cursor-default"
                  title="Get an answer to this follow-up"
                >
                  <Icon name="chevron" size={14} className="mt-0.5 shrink-0 text-accent" />
                  <span className="selectable">{f}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function AnswerCardView({ card, defaultOpen = true, compact = false }: { card: AnswerCard; defaultOpen?: boolean; compact?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const busy = card.status === 'streaming' || card.status === 'queued';
  const parsed = useMemo(() => parseAnswer(card.text), [card.text]);
  const spoken = parsed.sections.answer ?? parsed.sections.problem ?? card.text;

  return (
    <article className="rise overflow-hidden rounded-xl border border-line bg-surface" aria-busy={busy} aria-label={`Answer to: ${card.question}`}>
      <header className="flex items-start gap-2 border-b border-line bg-surface2/60 px-3 py-2.5">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="no-drag flex min-w-0 flex-1 items-start gap-2 text-left">
          <Icon name="chevron" size={14} className={cx('mt-1 shrink-0 text-muted transition-transform', open && 'rotate-90')} />
          <span className="min-w-0">
            <span className="selectable line-clamp-3 text-[13px] font-medium text-fg">{card.question}</span>
            <span className="mt-1 flex flex-wrap items-center gap-1.5">
              {card.category && <Chip tone="accent">{CATEGORY_LABELS[card.category]}</Chip>}
              {card.kind === 'coding' && card.codingLanguage && <Chip>{card.codingLanguage}</Chip>}
              {card.language === 'hi' && <Chip>हिन्दी</Chip>}
              <Chip>{card.format}</Chip>
              {card.origin === 'voice' && <Chip><Icon name="mic" size={11} /> heard</Chip>}
              {card.status === 'streaming' && <Chip tone="warn">generating…</Chip>}
              {card.status === 'queued' && <Chip tone="warn">queued</Chip>}
              {card.status === 'cancelled' && <Chip>stopped</Chip>}
              {card.status === 'error' && <Chip tone="danger">failed</Chip>}
              {card.cached && <Chip tone="ok">instant (cached)</Chip>}
            </span>
          </span>
        </button>
        <div className="flex shrink-0 items-center">
          {busy && <IconButton icon="stop" label="Stop generating" onClick={() => controller.cancel(card.id)} />}
          {!busy && <IconButton icon="x" label="Dismiss answer" onClick={() => controller.removeCard(card.id)} />}
        </div>
      </header>

      {open && (
        <div className="space-y-3 p-3">
          {card.status === 'error' && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/40 bg-danger/10 p-3 text-[13px] text-danger">
              <Icon name="alert" className="mt-0.5 shrink-0" />
              <div className="selectable">{card.error}</div>
            </div>
          )}
          <AnswerBody card={card} onFollowup={(q) => controller.ask(q, { kind: card.kind, origin: 'followup', format: card.format, codingLanguage: card.codingLanguage })} />
          {card.status === 'cancelled' && card.text === '' && <p className="text-xs text-muted">Stopped before any text was generated.</p>}

          {!busy && card.status !== 'queued' && (
            <footer className={cx('flex flex-wrap items-center gap-2 border-t border-line pt-2.5', compact && 'gap-1.5')}>
              {card.text && <CopyButton text={spoken} label="Copy answer" />}
              {card.kind === 'interview' && (
                <Segmented
                  label="Regenerate with length"
                  value={card.format}
                  options={FORMATS}
                  onChange={(f) => controller.regenerate(card.id, f)}
                />
              )}
              <Button size="sm" variant="ghost" icon="refresh" onClick={() => controller.regenerate(card.id)}>
                Regenerate
              </Button>
              {card.latencyMs !== null && (
                <span className="ml-auto text-[11px] text-muted" title={`${card.provider} · ${card.model}`}>
                  {card.model}
                  {card.firstTokenMs ? ` · first word ${(card.firstTokenMs / 1000).toFixed(1)}s` : ''} · {(card.latencyMs / 1000).toFixed(1)}s
                </span>
              )}
            </footer>
          )}
        </div>
      )}
    </article>
  );
}
