import { useCallback, useEffect, useState } from 'react';
import type { TurnRecord } from '../../shared/types';
import { CATEGORY_LABELS } from '../../shared/types';
import { AnswerBody } from '../components/AnswerCardView';
import { CopyButton } from '../components/Prose';
import { Button, Chip, EmptyState, Icon, IconButton, cx, inputCls } from '../components/ui';
import { controller, useApp } from '../core/controller';

export function HistoryView() {
  const sessions = useApp((s) => s.sessions);
  const [selected, setSelected] = useState<number | null>(null);
  const [turns, setTurns] = useState<TurnRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);

  const load = useCallback(async (id: number) => {
    setLoading(true);
    setTurns(await controller.loadTurns(id));
    setLoading(false);
  }, []);

  useEffect(() => {
    if (selected === null && sessions.length > 0) setSelected(sessions[0].id);
    if (selected !== null && !sessions.some((s) => s.id === selected)) setSelected(sessions[0]?.id ?? null);
  }, [sessions, selected]);

  useEffect(() => {
    if (selected !== null) void load(selected);
    else setTurns([]);
  }, [selected, load, sessions]);

  if (sessions.length === 0)
    return (
      <div className="p-4">
        <EmptyState icon="history" title="No saved sessions yet">
          Every answered question is saved here (encrypted on this device). You can turn history off in Settings → Privacy.
        </EmptyState>
      </div>
    );

  const current = sessions.find((s) => s.id === selected);

  return (
    <div className="grid h-full min-h-0 grid-cols-[280px_1fr] gap-4 p-4">
      <ul className="min-h-0 space-y-1.5 overflow-y-auto pr-1" aria-label="Sessions">
        {sessions.map((s) => (
          <li key={s.id}>
            <div className={cx('rounded-lg border p-2.5', selected === s.id ? 'border-accent/50 bg-accent-soft' : 'border-line bg-surface hover:bg-surface2')}>
              {renaming === s.id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (title.trim()) void controller.renameSession(s.id, title.trim());
                    setRenaming(null);
                  }}
                >
                  <input autoFocus aria-label="Session title" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => setRenaming(null)} className={inputCls} maxLength={120} />
                </form>
              ) : (
                <button type="button" onClick={() => setSelected(s.id)} className="no-drag block w-full text-left">
                  <span className="block truncate text-[13px] font-medium text-fg">{s.title}</span>
                  <span className="mt-0.5 flex items-center gap-2 text-[11px] text-muted">
                    <span>{new Date(s.startedAt).toLocaleString()}</span>
                    <Chip>{s.turnCount} Q</Chip>
                    {s.mode !== 'live' && <Chip tone="accent">{s.mode}</Chip>}
                  </span>
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>

      <div className="min-h-0 overflow-y-auto pr-1">
        {current && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="mr-auto truncate text-base font-semibold">{current.title}</h2>
              <Button size="sm" icon="edit" onClick={() => (setTitle(current.title), setRenaming(current.id))}>
                Rename
              </Button>
              <Button size="sm" icon="download" onClick={() => void controller.exportSession(current.id)} disabled={turns.length === 0}>
                Export .md
              </Button>
              {confirmDelete === current.id ? (
                <>
                  <Button size="sm" variant="danger" icon="trash" onClick={() => (void controller.deleteSession(current.id), setConfirmDelete(null))}>
                    Confirm delete
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>
                    Cancel
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="ghost" icon="trash" onClick={() => setConfirmDelete(current.id)}>
                  Delete
                </Button>
              )}
            </div>
            {loading && <p className="text-xs text-muted">Loading…</p>}
            {!loading && turns.length === 0 && (
              <EmptyState icon="history" title="No saved answers in this session">
                Answers are only stored while “Save history” is on.
              </EmptyState>
            )}
            <div className="space-y-3">
              {turns.map((t) => (
                <article key={t.id} className="rounded-xl border border-line bg-surface p-3">
                  <header className="mb-2 flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="selectable text-[13px] font-medium">{t.question}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <Chip tone="accent">{CATEGORY_LABELS[t.category]}</Chip>
                        <Chip>{t.format}</Chip>
                        <Chip>{t.model}</Chip>
                        <span className="text-[11px] text-muted">{new Date(t.createdAt).toLocaleTimeString()} · {(t.latencyMs / 1000).toFixed(1)}s</span>
                      </div>
                    </div>
                    <CopyButton text={t.answer} label="Copy" />
                    <IconButton icon="trash" label="Delete this answer" onClick={() => void controller.deleteTurn(t.id).then(() => load(t.sessionId))} />
                  </header>
                  <AnswerBody card={{ text: t.answer, status: 'done', kind: t.category === 'coding' ? 'coding' : 'interview' }} />
                </article>
              ))}
            </div>
          </>
        )}
        <p className="mt-4 flex items-center gap-1.5 text-[11px] text-muted">
          <Icon name="lock" size={12} /> Stored encrypted (AES-256-GCM) in a local SQLite database.
        </p>
      </div>
    </div>
  );
}
