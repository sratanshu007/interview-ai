import { findTechnologies } from '../../shared/techDictionary';
import type { EducationItem, ExperienceItem, ProjectItem, ResumeProfile } from '../../shared/types';

type SectionName = 'summary' | 'skills' | 'experience' | 'projects' | 'education' | 'achievements';

const HEADINGS: Record<SectionName, string[]> = {
  summary: ['summary', 'professional summary', 'profile', 'objective', 'career objective', 'about me', 'about'],
  skills: ['skills', 'technical skills', 'core competencies', 'key skills', 'technologies', 'tech stack', 'expertise', 'skills & tools', 'skills and tools', 'technical expertise', 'areas of expertise'],
  experience: ['experience', 'work experience', 'professional experience', 'employment history', 'work history', 'career history', 'internships', 'internship experience', 'employment'],
  projects: ['projects', 'personal projects', 'academic projects', 'key projects', 'selected projects', 'project experience', 'side projects'],
  education: ['education', 'academic background', 'academics', 'qualifications', 'education & training', 'education and training', 'academic qualifications'],
  achievements: ['achievements', 'accomplishments', 'awards', 'honors', 'honours', 'awards & honors', 'awards and honors', 'certifications', 'certificates', 'licenses & certifications', 'publications', 'extracurricular', 'achievements & certifications'],
};

const HEADING_LOOKUP = new Map<string, SectionName>();
for (const [section, names] of Object.entries(HEADINGS) as [SectionName, string[]][]) {
  for (const n of names) HEADING_LOOKUP.set(n, section);
}

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE = `(?:${MONTH}\\.?,?\\s+\\d{4}|\\d{1,2}[/-]\\d{4}|\\d{4})`;
const PRESENT = '(?:present|current|now|ongoing|till date|to date)';
const DATE_RANGE = new RegExp(`${DATE}\\s*(?:-|–|—|to)\\s*(?:${DATE}|${PRESENT})`, 'i');
const SINGLE_YEAR_RANGE = /\b(?:19|20)\d{2}\s*(?:-|–|—)\s*(?:(?:19|20)?\d{2}|present)\b/i;
const BULLET = /^\s*[-•*▪●◦·–—‣⁃■□➢➤>]\s+/;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

function normalizeHeading(line: string): string {
  return line
    .toLowerCase()
    .replace(/[:_|]+$/g, '')
    .replace(/[^a-z& ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function headingOf(line: string): SectionName | null {
  const t = line.trim();
  if (!t || t.length > 40 || BULLET.test(t)) return null;
  return HEADING_LOOKUP.get(normalizeHeading(t)) ?? null;
}

function findPeriod(line: string): { period?: string; rest: string } {
  const m = DATE_RANGE.exec(line) ?? SINGLE_YEAR_RANGE.exec(line);
  if (!m) return { rest: line.trim() };
  const rest = (line.slice(0, m.index) + ' ' + line.slice(m.index + m[0].length))
    .replace(/[()|,]+\s*$/g, '')
    .replace(/^\s*[()|,–—-]+/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { period: m[0].trim(), rest: rest.replace(/[|,–—-]\s*$/, '').trim() };
}

const IRREGULAR_VERBS = new Set(['led', 'built', 'ran', 'wrote', 'drove', 'cut', 'won', 'grew', 'made', 'set', 'took', 'got', 'saved', 'taught', 'brought', 'began', 'spearheaded']);

/** True for lines that read like a description sentence rather than a title/company/location. */
function looksLikeDetail(line: string): boolean {
  const t = line.replace(BULLET, '').trim();
  if (t.length > 60 || /[.;]$/.test(t)) return true;
  const first = (t.split(/\s+/)[0] ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (first.length > 3 && first.endsWith('ed')) return true;
  return IRREGULAR_VERBS.has(first);
}

interface RawEntry {
  heading: string;
  period?: string;
  details: string[];
}

/**
 * Splits a section into entries: a heading (1-2 short lines, often containing a date range)
 * followed by bullet/description lines.
 */
export function parseEntries(lines: string[]): RawEntry[] {
  const entries: RawEntry[] = [];
  let cur: RawEntry | null = null;
  let pending: string[] = [];

  const flushPendingAsEntry = () => {
    if (pending.length) {
      entries.push({ heading: pending.join(' — '), details: [] });
      pending = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const isBullet = BULLET.test(line);
    const text = line.replace(BULLET, '').trim();

    if (isBullet || line.length >= 90) {
      if (!cur) {
        cur = { heading: pending.join(' — ') || 'Entry', details: [] };
        pending = [];
      }
      cur.details.push(text);
      continue;
    }

    const { period, rest } = findPeriod(line);
    if (period) {
      if (cur) entries.push(cur);
      const heading = [...pending, rest].filter(Boolean).join(' — ');
      pending = [];
      cur = { heading: heading || rest || 'Entry', period, details: [] };
      continue;
    }

    // short plain line
    if (cur && looksLikeDetail(line)) {
      cur.details.push(text); // un-bulleted description line
    } else if (cur && cur.details.length > 0) {
      entries.push(cur);
      cur = null;
      pending = [line];
    } else if (cur) {
      cur.heading += ` — ${line}`; // e.g. company / location line after "Title  2020 - 2023"
    } else {
      pending.push(line);
    }
  }
  if (cur) entries.push(cur);
  else flushPendingAsEntry();
  return entries;
}

function splitList(text: string): string[] {
  return text
    .split(/[,;|•·\n]|\s{2,}/)
    .map((s) => s.replace(BULLET, '').trim())
    .filter(Boolean);
}

function parseSkills(lines: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const l of lines) {
    // "Languages: Java, Python" -> keep only the values
    const withoutLabel = l.replace(/^[^:,;|]{1,30}:\s*/, '');
    for (const tokenRaw of splitList(withoutLabel)) {
      const token = tokenRaw.replace(/^[()]+|[()]+$/g, '').replace(/\.$/, '').trim();
      if (!token || token.length > 40 || token.split(' ').length > 5) continue;
      const key = token.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(token);
    }
  }
  return out.slice(0, 80);
}

function guessName(lines: string[]): string | undefined {
  for (const l of lines.slice(0, 6)) {
    const t = l.trim();
    if (!t || t.length > 40 || /[0-9@:/]/.test(t)) continue;
    if (headingOf(t)) continue;
    const parts = t.split(/\s+/);
    if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => /^[\p{Lu}][\p{L}.'-]*$/u.test(p) || /^[\p{Lu}\p{L}.'-]+$/u.test(p))) {
      return t;
    }
  }
  return undefined;
}

/** Heuristic, deterministic resume parser. Never invents content: everything returned is text from the resume. */
export function parseResumeText(text: string): ResumeProfile {
  const lines = text.split('\n').map((l) => l.replace(/\s+$/, ''));
  const sections = new Map<SectionName, string[]>();
  const header: string[] = [];
  let current: SectionName | null = null;

  for (const line of lines) {
    const h = headingOf(line);
    if (h) {
      current = h;
      if (!sections.has(h)) sections.set(h, []);
      continue;
    }
    if (current) sections.get(current)!.push(line);
    else header.push(line);
  }

  const skillLines = sections.get('skills') ?? [];
  const experience: ExperienceItem[] = parseEntries(sections.get('experience') ?? []).map((e) => ({
    heading: e.heading,
    period: e.period,
    details: e.details,
  }));
  const projects: ProjectItem[] = parseEntries(sections.get('projects') ?? []).map((e) => {
    const [namePart] = e.heading.split(/\s[|–—]\s|\s-\s|:\s/);
    return {
      name: (namePart || e.heading).trim(),
      details: e.details,
      technologies: findTechnologies([e.heading, ...e.details].join('\n')),
    };
  });
  const education: EducationItem[] = parseEntries(sections.get('education') ?? []).map((e) => ({
    heading: e.heading,
    period: e.period,
    details: e.details,
  }));
  const achievements = (sections.get('achievements') ?? [])
    .map((l) => l.replace(BULLET, '').trim())
    .filter((l) => l.length > 2)
    .slice(0, 40);

  let skills = parseSkills(skillLines);
  const technologies = findTechnologies(text).slice(0, 80);
  if (skills.length === 0) skills = technologies.slice(0, 30);

  return {
    name: guessName(header.length ? header : lines),
    email: EMAIL.exec(text)?.[0],
    skills,
    experience,
    projects,
    education,
    technologies,
    achievements,
  };
}
