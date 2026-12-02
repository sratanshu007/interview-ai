import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';

export const MAX_RESUME_BYTES = 8 * 1024 * 1024;
const MAX_CHARS = 120_000;

export type ResumeKind = 'pdf' | 'docx';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Converts mammoth's HTML into plain text, turning list items into "• " bullet lines. */
export function htmlToText(html: string): string {
  return html
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/(?:li|p|h[1-6]|tr|ul|ol|div)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:td|th)>/gi, '  ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    });
}

export function sniffResumeKind(buf: Buffer, fileName: string): ResumeKind | null {
  if (buf.length > 5 && buf.toString('ascii', 0, 5) === '%PDF-') return 'pdf';
  if (buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && /\.docx$/i.test(fileName)) return 'docx';
  return null;
}

/** Extracts plain text from a PDF or DOCX resume. Throws a user-readable Error on failure. */
export async function extractResumeText(buf: Buffer, fileName: string): Promise<string> {
  if (buf.length > MAX_RESUME_BYTES) throw new Error('Resume is larger than 8 MB.');
  const kind = sniffResumeKind(buf, fileName);
  if (!kind) throw new Error('Unsupported file. Upload a PDF or DOCX resume.');

  let text = '';
  if (kind === 'pdf') {
    try {
      const pdf = await getDocumentProxy(new Uint8Array(buf));
      const out = await extractText(pdf, { mergePages: true });
      text = Array.isArray(out.text) ? out.text.join('\n') : out.text;
    } catch (e) {
      throw new Error(`Could not read the PDF (${e instanceof Error ? e.message : 'unknown error'}). Is it password protected?`);
    }
  } else {
    try {
      // HTML keeps list structure, so bullets survive (extractRawText drops them).
      const out = await mammoth.convertToHtml({ buffer: buf });
      text = htmlToText(out.value);
    } catch (e) {
      throw new Error(`Could not read the DOCX (${e instanceof Error ? e.message : 'unknown error'}).`);
    }
  }

  text = text.replace(/\r\n/g, '\n').replace(/ /g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length < 30) {
    throw new Error('No readable text found. Scanned/image-only PDFs are not supported - export a text-based PDF or DOCX.');
  }
  return text.slice(0, MAX_CHARS);
}
