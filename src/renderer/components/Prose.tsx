import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';
import { Icon } from './ui';

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function CopyButton({ text, label = 'Copy', className = '' }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        if (await copyText(text)) {
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        }
      }}
      className={`no-drag inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted transition-colors hover:bg-surface3 hover:text-fg ${className}`}
      aria-label={done ? 'Copied' : label}
    >
      <Icon name={done ? 'check' : 'copy'} size={13} />
      {done ? 'Copied' : label}
    </button>
  );
}

export function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  return (
    <div className="selectable my-2 overflow-hidden rounded-lg border border-line bg-code">
      <div className="flex items-center justify-between border-b border-line px-3 py-1">
        <span className="font-mono text-[11px] uppercase tracking-wide text-muted">{lang || 'code'}</span>
        <CopyButton text={code} label="Copy code" />
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12.5px] leading-relaxed text-fg">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('**')) out.push(<strong key={i++} className="font-semibold text-fg">{tok.slice(2, -2)}</strong>);
    else out.push(<code key={i++} className="rounded bg-surface3 px-1 py-0.5 font-mono text-[0.9em]">{tok.slice(1, -1)}</code>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Block = { t: 'p'; text: string } | { t: 'ul'; items: string[] } | { t: 'ol'; items: string[] } | { t: 'code'; lang: string; code: string };

export function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ t: 'p', text: para.join(' ') });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*```(\w[\w+#.-]*)?\s*$/.exec(line);
    if (fence) {
      flush();
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
      blocks.push({ t: 'code', lang: fence[1] ?? '', code: code.join('\n') });
      continue;
    }
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      flush();
      const kind = ul ? 'ul' : 'ol';
      const last = blocks[blocks.length - 1];
      if (last && last.t === kind) last.items.push((ul ?? ol)![1]);
      else blocks.push({ t: kind, items: [(ul ?? ol)![1]] } as Block);
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}

/** Small, dependency-free renderer for the answer subset of Markdown (paragraphs, lists, bold, code). */
export function Prose({ text, streaming }: { text: string; streaming?: boolean }) {
  const blocks = parseBlocks(text);
  return (
    <div className="space-y-2 leading-relaxed">
      {blocks.map((b, i) => {
        const isLast = i === blocks.length - 1;
        const caret = streaming && isLast ? 'caret' : '';
        if (b.t === 'code') return <CodeBlock key={i} code={b.code} lang={b.lang} />;
        if (b.t === 'p') return <p key={i} className={caret}>{inline(b.text)}</p>;
        const Tag = b.t === 'ul' ? 'ul' : 'ol';
        return (
          <Tag key={i} className={`ml-5 space-y-1 ${b.t === 'ul' ? 'list-disc' : 'list-decimal'} marker:text-accent`}>
            {b.items.map((it, j) => (
              <li key={j} className={streaming && isLast && j === b.items.length - 1 ? 'caret' : ''}>
                <Fragment>{inline(it)}</Fragment>
              </li>
            ))}
          </Tag>
        );
      })}
    </div>
  );
}
