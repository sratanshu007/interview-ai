// Parser for the sectioned answers produced by the model (works on partial/streaming text).

export type SectionKey =
  | 'answer'
  | 'explanation'
  | 'example'
  | 'technical'
  | 'followups'
  | 'problem'
  | 'algorithm'
  | 'code'
  | 'time'
  | 'space'
  | 'edge_cases'
  | 'alternatives';

export interface ParsedAnswer {
  sections: Partial<Record<SectionKey, string>>;
  /** Section keys in the order they appeared. */
  order: SectionKey[];
  /** Parsed bullet list of the FOLLOWUPS section. */
  followups: string[];
  /** Text emitted before the first heading (usually empty). */
  preamble: string;
}

const HEADING_ALIASES: Record<string, SectionKey> = {
  ANSWER: 'answer',
  'DIRECT ANSWER': 'answer',
  EXPLANATION: 'explanation',
  'SHORT EXPLANATION': 'explanation',
  EXAMPLE: 'example',
  'PRACTICAL EXAMPLE': 'example',
  TECHNICAL: 'technical',
  'TECHNICAL DETAILS': 'technical',
  'TECHNICAL EXPLANATION': 'technical',
  FOLLOWUPS: 'followups',
  'FOLLOW UPS': 'followups',
  'FOLLOW-UPS': 'followups',
  'FOLLOW UP QUESTIONS': 'followups',
  'FOLLOWUP QUESTIONS': 'followups',
  PROBLEM: 'problem',
  'PROBLEM EXPLANATION': 'problem',
  ALGORITHM: 'algorithm',
  APPROACH: 'algorithm',
  CODE: 'code',
  SOLUTION: 'code',
  TIME: 'time',
  'TIME COMPLEXITY': 'time',
  SPACE: 'space',
  'SPACE COMPLEXITY': 'space',
  EDGE_CASES: 'edge_cases',
  'EDGE CASES': 'edge_cases',
  ALTERNATIVES: 'alternatives',
  'ALTERNATIVE APPROACHES': 'alternatives',
};

function headingKey(line: string): SectionKey | null {
  const trimmed = line.trim();
  let m = /^#{1,6}\s*([A-Za-z_][A-Za-z_ \-]{1,40}?)\s*:?\s*#*$/.exec(trimmed);
  if (!m) m = /^(?:\*\*|__)\s*([A-Za-z_][A-Za-z_ \-]{1,40}?)\s*:?\s*(?:\*\*|__)\s*:?$/.exec(trimmed);
  if (!m) m = /^([A-Z][A-Z_ \-]{1,40}):$/.exec(trimmed);
  if (!m) return null;
  const name = m[1].trim().toUpperCase().replace(/\s+/g, ' ');
  return HEADING_ALIASES[name] ?? HEADING_ALIASES[name.replace(/_/g, ' ')] ?? null;
}

const PARTIAL_HEADING = /^\s{0,3}(?:#{1,6}|\*\*|__)\s*[A-Za-z_ \-]{0,40}(?:\*{0,2}|_{0,2}):?$/;

export function parseFollowups(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^([-*•]|\d+[.)])\s+/.test(l))
    .map((l) => l.replace(/^([-*•]|\d+[.)])\s+/, '').replace(/^\*\*|\*\*$/g, '').trim())
    .filter(Boolean);
}

export function parseAnswer(raw: string, streaming = false): ParsedAnswer {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');

  // While streaming, the last (unterminated) line may be the start of a heading: hide it.
  if (streaming && lines.length > 0) {
    const last = lines[lines.length - 1];
    if (last && PARTIAL_HEADING.test(last) && headingKey(last) === null) lines.pop();
  }

  const buckets = new Map<SectionKey, string[]>();
  const order: SectionKey[] = [];
  const pre: string[] = [];
  let current: SectionKey | null = null;
  let inFence = false;

  for (const line of lines) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const key = inFence || /^\s*```/.test(line) ? null : headingKey(line);
    if (key) {
      current = key;
      if (!buckets.has(key)) {
        buckets.set(key, []);
        order.push(key);
      }
      continue;
    }
    if (current) buckets.get(current)!.push(line);
    else pre.push(line);
  }

  const sections: Partial<Record<SectionKey, string>> = {};
  for (const [k, v] of buckets) sections[k] = v.join('\n').trim();

  // Model ignored the format entirely: treat everything as the answer.
  if (order.length === 0) {
    const text = pre.join('\n').trim();
    return { sections: text ? { answer: text } : {}, order: text ? ['answer'] : [], followups: [], preamble: '' };
  }

  return {
    sections,
    order,
    followups: sections.followups ? parseFollowups(sections.followups) : [],
    preamble: pre.join('\n').trim(),
  };
}

/** Plain text of the spoken part of an answer (used as conversation context). */
export function spokenText(raw: string): string {
  const p = parseAnswer(raw);
  return (p.sections.answer ?? p.sections.problem ?? raw).trim();
}
