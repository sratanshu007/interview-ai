import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractResumeText } from '../../src/server/resume/extract';
import { parseResumeText } from '../../src/server/resume/parser';

const fixture = (n: string) => readFileSync(join(__dirname, '..', 'fixtures', n));

function expectGoodProfile(text: string) {
  const p = parseResumeText(text);
  expect(p.name).toBe('Priya Sharma');
  expect(p.email).toBe('priya.sharma@example.com');
  expect(p.skills).toEqual(expect.arrayContaining(['JavaScript', 'TypeScript', 'Python', 'SQL', 'React', 'Node.js', 'Docker', 'PostgreSQL']));
  expect(p.technologies).toEqual(expect.arrayContaining(['React', 'TypeScript', 'Node.js', 'Redis', 'Django', 'MongoDB', 'AWS']));

  expect(p.experience).toHaveLength(2);
  expect(p.experience[0].heading).toContain('Software Engineer');
  expect(p.experience[0].heading).toContain('Acme Technologies');
  expect(p.experience[0].period).toMatch(/2022.*Present/i);
  expect(p.experience[0].details.join(' ')).toContain('Redis caching');
  expect(p.experience[1].heading).toContain('Junior Developer');
  expect(p.experience[1].period).toMatch(/2020/);

  expect(p.projects.map((x) => x.name)).toEqual(['InterviewPrep', 'ExpenseTracker']);
  expect(p.projects[0].technologies).toEqual(expect.arrayContaining(['React', 'Node.js', 'MongoDB']));

  expect(p.education).toHaveLength(1);
  expect(p.education[0].heading).toContain('IIT Kanpur');
  expect(p.education[0].period).toMatch(/2016.*2020/);

  expect(p.achievements.join(' ')).toContain('Smart India Hackathon');
  expect(p.achievements.join(' ')).toContain('AWS Certified');
}

describe('resume extraction + parsing', () => {
  it('parses a DOCX resume', async () => {
    expectGoodProfile(await extractResumeText(fixture('resume.docx'), 'resume.docx'));
  });
  it('parses a PDF resume', async () => {
    expectGoodProfile(await extractResumeText(fixture('resume.pdf'), 'resume.pdf'));
  });
  it('rejects unsupported files and image-only PDFs with readable errors', async () => {
    await expect(extractResumeText(Buffer.from('hello world, not a resume'), 'x.txt')).rejects.toThrow(/PDF or DOCX/);
    await expect(extractResumeText(fixture('empty.pdf'), 'empty.pdf')).rejects.toThrow(/No readable text/);
  });
  it('rejects oversized files', async () => {
    await expect(extractResumeText(Buffer.alloc(9 * 1024 * 1024, 1), 'big.pdf')).rejects.toThrow(/8 MB/);
  });
  it('never invents content for an unstructured resume', () => {
    const p = parseResumeText('Some text about working with Python and Docker in a team. No headings at all here.');
    expect(p.experience).toEqual([]);
    expect(p.projects).toEqual([]);
    expect(p.education).toEqual([]);
    expect(p.skills).toEqual(expect.arrayContaining(['Python', 'Docker']));
  });
  it('handles heading-first layouts and bullet characters', () => {
    const p = parseResumeText(
      ['Alex Roe', 'EXPERIENCE', 'Acme Corp', 'Senior Engineer', '2019 – 2023', '• Led a team of 5', '• Migrated to Kubernetes', 'SKILLS', 'Go, Rust, Kubernetes'].join('\n'),
    );
    expect(p.experience).toHaveLength(1);
    expect(p.experience[0].heading).toBe('Acme Corp — Senior Engineer');
    expect(p.experience[0].details).toEqual(['Led a team of 5', 'Migrated to Kubernetes']);
    expect(p.skills).toEqual(['Go', 'Rust', 'Kubernetes']);
  });
});
