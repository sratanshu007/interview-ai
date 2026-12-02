// Tiny logger that can never leak credentials: every line is passed through redact().
// It deliberately logs metadata only - never transcripts, questions, answers or resume text.

const secrets = new Set<string>();

/** Register a secret value (API key) so that any appearance of it in a log line is masked. */
export function registerSecret(value: string | null | undefined): void {
  if (value && value.length >= 6) secrets.add(value);
}

export function unregisterSecret(value: string | null | undefined): void {
  if (value) secrets.delete(value);
}

const PATTERNS: RegExp[] = [
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g,
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g,
  /\bgsk_[A-Za-z0-9]{16,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

export function redact(text: string): string {
  let out = text;
  for (const s of secrets) if (s) out = out.split(s).join('[REDACTED]');
  for (const re of PATTERNS) out = out.replace(re, '[REDACTED]');
  out = out.replace(/([?&](?:key|token|api_?key|access_token)=)[^&\s"']+/gi, '$1[REDACTED]');
  out = out.replace(/((?:x-api-key|authorization|x-goog-api-key)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[REDACTED]');
  return out;
}

type Sink = (line: string) => void;
let sink: Sink | null = null;
export function setLogSink(fn: Sink | null): void {
  sink = fn;
}

function fmt(args: unknown[]): string {
  return args
    .map((a) => {
      if (a instanceof Error) return `${a.name}: ${a.message}`;
      if (typeof a === 'string') return a;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(' ');
}

function write(level: string, args: unknown[]): void {
  const line = redact(`${new Date().toISOString()} [${level}] ${fmt(args)}`);
  if (process.env.INTERVIEWAI_QUIET !== '1') {
    (level === 'ERROR' ? console.error : level === 'WARN' ? console.warn : console.log)(line);
  }
  sink?.(line);
}

export const log = {
  debug: (...a: unknown[]) => {
    if (process.env.INTERVIEWAI_DEBUG === '1') write('DEBUG', a);
  },
  info: (...a: unknown[]) => write('INFO', a),
  warn: (...a: unknown[]) => write('WARN', a),
  error: (...a: unknown[]) => write('ERROR', a),
};
