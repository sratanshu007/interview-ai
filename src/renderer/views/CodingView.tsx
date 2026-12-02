import { useMemo, useState } from 'react';
import { CODING_LANGUAGES } from '../../shared/types';
import type { CodingLanguage } from '../../shared/types';
import { AnswerCardView } from '../components/AnswerCardView';
import { Button, Card, EmptyState, Field, inputCls } from '../components/ui';
import { controller, useApp } from '../core/controller';

const EXAMPLES = [
  'Given an array of integers and a target, return indices of the two numbers that add up to the target.',
  'Implement an LRU cache with O(1) get and put.',
  'Write a SQL query to find the second highest salary from an Employee table.',
  'Build a debounced search input component that fetches suggestions.',
];

export function CodingView() {
  const settings = useApp((s) => s.settings);
  const cards = useApp((s) => s.cards);
  const connection = useApp((s) => s.connection);
  const [problem, setProblem] = useState('');
  const [lang, setLang] = useState<CodingLanguage | null>(null);
  const language = lang ?? settings?.answer.defaultCodingLanguage ?? 'Python';
  const coding = useMemo(() => cards.filter((c) => c.kind === 'coding'), [cards]);
  const busy = coding.some((c) => c.status === 'streaming' || c.status === 'queued');

  const solve = () => {
    if (!problem.trim()) return;
    if (controller.ask(problem, { kind: 'coding', origin: 'typed', codingLanguage: language })) setProblem('');
  };

  return (
    <div className="mx-auto grid max-w-5xl gap-4 p-4">
      <Card title="Coding interview engine">
        <p className="mb-3 text-xs text-muted">
          Paste or describe the problem. You get the problem restated, the algorithm, a runnable solution, time and space complexity, edge cases and alternatives. Spoken coding questions in the Live tab use this engine automatically.
        </p>
        <Field label="Problem" htmlFor="coding-problem">
          <textarea
            id="coding-problem"
            rows={5}
            value={problem}
            onChange={(e) => setProblem(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) solve();
            }}
            placeholder="e.g. Reverse a linked list in place… (Ctrl/⌘+Enter to solve)"
            className={`${inputCls} resize-y`}
          />
        </Field>
        <div className="mt-1 flex flex-wrap items-end gap-3">
          <Field label="Language / framework" htmlFor="coding-lang">
            <select id="coding-lang" value={language} onChange={(e) => setLang(e.target.value as CodingLanguage)} className={`${inputCls} w-44`}>
              {CODING_LANGUAGES.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </Field>
          <div className="mb-1.5 flex gap-2">
            <Button variant="primary" icon="code" onClick={solve} disabled={!problem.trim() || connection !== 'open'}>
              Solve
            </Button>
            {busy && (
              <Button variant="danger" icon="stop" onClick={() => controller.cancelAll()}>
                Stop
              </Button>
            )}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {EXAMPLES.map((ex) => (
            <button key={ex} type="button" onClick={() => setProblem(ex)} className="no-drag rounded-full border border-line bg-surface2 px-2.5 py-1 text-[11px] text-muted hover:border-accent/50 hover:text-fg">
              {ex.length > 52 ? ex.slice(0, 50) + '…' : ex}
            </button>
          ))}
        </div>
      </Card>

      {coding.length === 0 ? (
        <EmptyState icon="code" title="Solutions appear here">
          Choose a language and press Solve. Follow-up questions about a solution keep the same conversation context.
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {coding.map((c, i) => (
            <AnswerCardView key={c.id} card={c} defaultOpen={i === 0} />
          ))}
        </div>
      )}
    </div>
  );
}
