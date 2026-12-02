import { describe, expect, it } from 'vitest';
import { detectLanguage } from '../../src/shared/language';
import { analyzeUtterance, isHallucination, QuestionAccumulator } from '../../src/shared/question';
import { classifyQuestion } from '../../src/shared/classifier';
import { parseAnswer, parseFollowups, spokenText } from '../../src/shared/answerSections';
import { buildSystemPrompt, buildCodingSystemPrompt, formatResumeForPrompt } from '../../src/shared/prompts';
import { defaultSettings, mergeSettings } from '../../src/shared/settings';
import { findTechnologies } from '../../src/shared/techDictionary';

describe('language detection', () => {
  it('detects English', () => {
    expect(detectLanguage('What is the difference between a process and a thread?').lang).toBe('en');
  });
  it('detects Devanagari Hindi', () => {
    expect(detectLanguage('आप अपने बारे में बताइए').script).toBe('devanagari');
    expect(detectLanguage('React में state क्या होता है?').lang).toBe('hi');
  });
  it('detects Hinglish', () => {
    const r = detectLanguage('Aap apne baare mein bataiye, kya experience hai?');
    expect(r).toEqual({ lang: 'hi', script: 'latin' });
  });
  it('does not flag English with the word "to" or "me"', () => {
    expect(detectLanguage('Can you tell me how to scale this?').lang).toBe('en');
  });
});

describe('question analysis', () => {
  it('recognises complete English questions', () => {
    expect(analyzeUtterance('What is a closure in JavaScript?')).toEqual({ isQuestion: true, complete: true });
    expect(analyzeUtterance('Tell me about yourself.')).toEqual({ isQuestion: true, complete: true });
    expect(analyzeUtterance('Explain the event loop')).toMatchObject({ isQuestion: true, complete: true });
  });
  it('recognises Hindi and Hinglish questions', () => {
    expect(analyzeUtterance('React में useEffect क्या करता है?').isQuestion).toBe(true);
    expect(analyzeUtterance('Docker aur Kubernetes mein kya difference hai?').isQuestion).toBe(true);
    expect(analyzeUtterance('अपने बारे में बताइए।').isQuestion).toBe(true);
  });
  it('marks cut-off sentences as incomplete', () => {
    expect(analyzeUtterance('What is the difference between').complete).toBe(false);
    expect(analyzeUtterance('Tell me about a time when you had a conflict with').complete).toBe(false);
  });
  it('ignores statements', () => {
    expect(analyzeUtterance('Thanks for joining the call today.').isQuestion).toBe(false);
    expect(analyzeUtterance('We are a product company based in Pune.').isQuestion).toBe(false);
  });
  it('filters Whisper hallucinations', () => {
    expect(isHallucination('Thank you.')).toBe(true);
    expect(isHallucination('you')).toBe(true);
    expect(isHallucination('What is REST?')).toBe(false);
  });
});

describe('QuestionAccumulator', () => {
  it('emits a complete question immediately', () => {
    const acc = new QuestionAccumulator();
    const q = acc.push('What is the CAP theorem?', 1000);
    expect(q?.text).toBe('What is the CAP theorem?');
    expect(q?.language).toBe('en');
  });
  it('merges a question split by a pause', () => {
    const acc = new QuestionAccumulator();
    expect(acc.push('What is the difference between', 1000)).toBeNull();
    const q = acc.push('SQL and NoSQL databases?', 2500);
    expect(q?.text).toBe('What is the difference between SQL and NoSQL databases?');
  });
  it('emits a cut-off question after the wait', () => {
    const acc = new QuestionAccumulator({ incompleteWaitMs: 2000 });
    expect(acc.push('Explain how garbage collection works in', 0)).toBeNull();
    expect(acc.tick(1000)).toBeNull();
    expect(acc.tick(2500)?.text).toContain('garbage collection');
  });
  it('keeps context from a statement that precedes the question', () => {
    const acc = new QuestionAccumulator();
    const q = acc.push("Okay, let's talk about your last project. What was your role in it?", 0);
    expect(q?.text).toMatch(/last project/);
    expect(q?.text).toMatch(/What was your role/);
  });
  it('drops stale statements and hallucinations', () => {
    const acc = new QuestionAccumulator();
    expect(acc.push('Thank you.', 0)).toBeNull();
    expect(acc.push('We are a product company based in Pune.', 100)).toBeNull();
    expect(acc.tick(10_000)).toBeNull();
    expect(acc.hasPending()).toBe(false);
  });
});

describe('classifier', () => {
  const cases: [string, string][] = [
    ['Tell me about yourself', 'hr'],
    ['What are your strengths and weaknesses?', 'hr'],
    ['Tell me about a time you had a conflict with a teammate', 'behavioral'],
    ['Write a function to reverse a linked list', 'coding'],
    ['What is the time complexity of binary search?', 'coding'],
    ['Design a URL shortener that can scale to a billion requests', 'system_design'],
    ['What is the difference between clustered and non-clustered index in SQL?', 'database'],
    ['Explain ACID properties in a database transaction', 'database'],
    ['How do you manage an underperforming team member?', 'management'],
    ['How would you prioritize the product roadmap using RICE?', 'product'],
    ['What are SOLID principles?', 'software_engineering'],
    ['How does Kubernetes handle rolling deployments?', 'devops_cloud'],
    ['Explain the event loop in JavaScript', 'technical'],
    ['अपने बारे में बताइए', 'hr'],
  ];
  for (const [q, cat] of cases) {
    it(`"${q}" -> ${cat}`, () => {
      expect(classifyQuestion(q).category).toBe(cat);
    });
  }
  it('falls back to general', () => {
    expect(classifyQuestion('What is your favourite colour?').category).toBe('general');
  });
});

describe('answer section parser', () => {
  const full = [
    '## ANSWER',
    'A closure is a function that remembers variables from where it was created.',
    '',
    '## EXAMPLE',
    'A counter factory.',
    '',
    '## TECHNICAL',
    '```js',
    '## not a heading inside code',
    'const c = () => 1;',
    '```',
    '',
    '## FOLLOWUPS',
    '- What is a memory leak with closures?',
    '- How do closures differ from classes?',
  ].join('\n');

  it('splits sections and ignores headings inside code fences', () => {
    const p = parseAnswer(full);
    expect(p.order).toEqual(['answer', 'example', 'technical', 'followups']);
    expect(p.sections.technical).toContain('## not a heading inside code');
    expect(p.followups).toHaveLength(2);
  });
  it('handles bold and colon heading variants', () => {
    const p = parseAnswer('**ANSWER**\nHello\n\nFOLLOWUPS:\n1. One\n2. Two');
    expect(p.sections.answer).toBe('Hello');
    expect(p.followups).toEqual(['One', 'Two']);
  });
  it('hides a half-streamed heading', () => {
    const p = parseAnswer('## ANSWER\nHello there\n## EXA', true);
    expect(p.sections.answer).toBe('Hello there');
    expect(p.order).toEqual(['answer']);
  });
  it('treats unformatted output as the answer', () => {
    expect(parseAnswer('Just some text').sections.answer).toBe('Just some text');
  });
  it('spokenText returns the answer section', () => {
    expect(spokenText(full)).toMatch(/^A closure/);
  });
  it('parses coding sections', () => {
    const p = parseAnswer('## PROBLEM\nP\n## ALGORITHM\n1. a\n## CODE\n```py\nx=1\n```\n## TIME\nO(n)\n## SPACE\nO(1)\n## EDGE_CASES\n- empty\n## ALTERNATIVES\n- b');
    expect(p.order).toEqual(['problem', 'algorithm', 'code', 'time', 'space', 'edge_cases', 'alternatives']);
  });
  it('parseFollowups ignores non-bullets', () => {
    expect(parseFollowups('intro\n- a\n* b\n3) c')).toEqual(['a', 'b', 'c']);
  });
});

describe('prompts', () => {
  it('embeds resume rules only when resume is present', () => {
    const base = { format: 'normal' as const, category: 'technical' as const, language: 'en' as const, script: 'latin' as const };
    const withResume = buildSystemPrompt({ ...base, resumeText: 'Skills: React' });
    expect(withResume).toContain('RESUME RULES');
    expect(withResume).toContain('Skills: React');
    expect(buildSystemPrompt({ ...base, resumeText: '' })).toContain('No resume is available');
  });
  it('switches language instructions', () => {
    const p = buildSystemPrompt({ format: 'short', category: 'hr', language: 'hi', script: 'devanagari', resumeText: '' });
    expect(p).toContain('Devanagari');
    expect(p).toContain('SHORT');
  });
  it('coding prompt includes language hint and all sections', () => {
    const p = buildCodingSystemPrompt({ codingLanguage: 'Python', language: 'en', script: 'latin' });
    for (const s of ['## PROBLEM', '## ALGORITHM', '## CODE', '## TIME', '## SPACE', '## EDGE_CASES', '## ALTERNATIVES']) expect(p).toContain(s);
    expect(p).toContain('Python 3.11');
  });
  it('formats resume and truncates', () => {
    const t = formatResumeForPrompt(
      { skills: ['React'], technologies: ['TypeScript'], experience: [{ heading: 'Dev at X', period: '2020-2023', details: ['Built things'] }], projects: [], education: [], achievements: ['Won hackathon'] },
      60,
    );
    expect(t.length).toBeLessThan(100);
    expect(t).toContain('truncated');
  });
});

describe('settings merge', () => {
  it('clamps and rejects invalid values', () => {
    const s = mergeSettings(defaultSettings(), {
      ai: { temperature: 99, mode: 'nonsense', maxTokens: { short: 1, detailed: 99999 }, providers: { ollama: { baseUrl: 'javascript:alert(1)', model: 'x' } } },
      answer: { contextTurns: -3, format: 'detailed' },
      speech: { silenceMs: 5 },
    });
    expect(s.ai.temperature).toBe(1.5);
    expect(s.ai.mode).toBe('local');
    expect(s.ai.maxTokens.short).toBe(64);
    expect(s.ai.maxTokens.detailed).toBe(8000);
    expect(s.ai.providers.ollama.baseUrl).toBe('http://127.0.0.1:11434');
    expect(s.ai.providers.ollama.model).toBe('x');
    expect(s.answer.contextTurns).toBe(0);
    expect(s.answer.format).toBe('detailed');
    expect(s.speech.silenceMs).toBe(400);
  });
  it('does not accept a cloud provider as local provider', () => {
    const s = mergeSettings(defaultSettings(), { ai: { localProviderId: 'openai' } });
    expect(s.ai.localProviderId).toBe('ollama');
  });
});

describe('tech dictionary', () => {
  it('finds technologies with special characters', () => {
    const found = findTechnologies('Built APIs in Node.js and C++, deployed with Docker on AWS; some C# and .NET; used React Native.');
    expect(found).toEqual(expect.arrayContaining(['Node.js', 'C++', 'Docker', 'AWS', 'C#', '.NET', 'React Native']));
  });
  it('does not match substrings', () => {
    const found = findTechnologies('We discussed gopher protocols and cascading changes in the javascripture.');
    expect(found).not.toContain('Go');
    expect(found).not.toContain('JavaScript');
  });
});
