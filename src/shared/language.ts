import type { Lang, Script } from './types';

const DEVANAGARI = /[ऀ-ॿ]/g;

/** Common Hindi words written in Latin script ("Hinglish") that are rare in plain English. */
const HINGLISH_MARKERS = new Set([
  'kya', 'kaise', 'kaisa', 'kaisi', 'kyun', 'kyon', 'kyu', 'kab', 'kahan', 'kaun', 'kitna', 'kitne', 'kaunsa', 'konsa',
  'hai', 'hain', 'hoga', 'hogi', 'tha', 'thi', 'the', 'ho',
  'aap', 'aapko', 'aapka', 'aapki', 'aapke', 'tum', 'tumhe', 'mujhe', 'main', 'mera', 'meri', 'mere', 'hum', 'humein',
  'batao', 'bataiye', 'batayiye', 'bataye', 'btao', 'samjhao', 'samjhaiye', 'samjhaye', 'sunao', 'dikhao',
  'ke', 'ka', 'ki', 'ko', 'se', 'mein', 'me', 'par', 'pe', 'liye', 'baare', 'bare', 'baarey',
  'nahi', 'nahin', 'aur', 'ya', 'lekin', 'toh', 'to', 'bhi', 'karo', 'karna', 'karte', 'karta', 'karti', 'kiya',
  'apne', 'apna', 'apni', 'wala', 'wali', 'wale', 'kaam', 'experience', // 'experience' is neutral; kept out of score below
]);
// words that are also valid English; they never count on their own.
const AMBIGUOUS = new Set(['to', 'me', 'ho', 'the', 'main', 'hum', 'par', 'se', 'ke', 'ka', 'ki', 'ko', 'experience']);

export interface LanguageInfo {
  lang: Lang;
  script: Script;
}

/**
 * Detects whether a text is English or Hindi (Devanagari or romanised "Hinglish").
 * Intended for short spoken utterances.
 */
export function detectLanguage(text: string): LanguageInfo {
  const letters = text.replace(/[^\p{L}]/gu, '');
  if (!letters) return { lang: 'en', script: 'latin' };
  const dev = (text.match(DEVANAGARI) ?? []).length;
  if (dev / letters.length > 0.3) return { lang: 'hi', script: 'devanagari' };

  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  let strong = 0;
  let weak = 0;
  for (const w of words) {
    if (!HINGLISH_MARKERS.has(w)) continue;
    if (AMBIGUOUS.has(w)) weak++;
    else strong++;
  }
  // Two distinctive Hindi words, or one distinctive plus several particles.
  if (strong >= 2 || (strong >= 1 && weak >= 2)) return { lang: 'hi', script: 'latin' };
  return { lang: 'en', script: 'latin' };
}
