import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrCreateMasterKey, Vault } from '../../src/server/security/vault';
import type { SafeStorageLike } from '../../src/server/security/vault';
import { redact, registerSecret } from '../../src/server/logger';
import { Store } from '../../src/server/db/store';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'iai-sec-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Fake OS keychain: "encrypts" by reversing + prefixing, enough to prove the key is not stored raw.
const fakeSafe = (available = true): SafeStorageLike => ({
  isEncryptionAvailable: () => available,
  encryptString: (s) => Buffer.from('ENC:' + [...s].reverse().join('')),
  decryptString: (b) => [...b.toString().slice(4)].reverse().join(''),
});

describe('Vault', () => {
  it('round-trips and uses a fresh IV each time', () => {
    const v = new Vault(Buffer.alloc(32, 7));
    const a = v.encrypt('hello ✓ नमस्ते');
    const b = v.encrypt('hello ✓ नमस्ते');
    expect(a).not.toBe(b);
    expect(v.decrypt(a)).toBe('hello ✓ नमस्ते');
  });
  it('detects tampering and wrong keys', () => {
    const v = new Vault(Buffer.alloc(32, 1));
    const blob = v.encrypt('secret');
    const raw = Buffer.from(blob.slice(3), 'base64');
    raw[raw.length - 1] ^= 1;
    expect(() => v.decrypt('v1:' + raw.toString('base64'))).toThrow();
    expect(() => new Vault(Buffer.alloc(32, 2)).decrypt(blob)).toThrow();
  });
});

describe('master key', () => {
  it('stores the key encrypted by the OS keychain when available', () => {
    const a = loadOrCreateMasterKey(dir, fakeSafe());
    expect(a.kind).toBe('os-keychain');
    const onDisk = readFileSync(join(dir, 'master.key'), 'utf8');
    expect(onDisk.startsWith('os:')).toBe(true);
    expect(onDisk).not.toContain(a.key.toString('base64'));
    const b = loadOrCreateMasterKey(dir, fakeSafe());
    expect(b.key.equals(a.key)).toBe(true);
  });
  it('falls back to a 0600 key file without a keychain', () => {
    const a = loadOrCreateMasterKey(dir, fakeSafe(false));
    expect(a.kind).toBe('file-key');
    if (process.platform !== 'win32') expect(statSync(join(dir, 'master.key')).mode & 0o777).toBe(0o600);
    expect(loadOrCreateMasterKey(dir, null).key.equals(a.key)).toBe(true);
  });
  it('refuses to open an OS-protected key without the keychain', () => {
    loadOrCreateMasterKey(dir, fakeSafe());
    expect(() => loadOrCreateMasterKey(dir, fakeSafe(false))).toThrow(/keychain/);
  });
});

describe('log redaction', () => {
  it('masks registered secrets and well-known key shapes', () => {
    registerSecret('my-super-secret-token-123');
    const line = redact(
      'calling with my-super-secret-token-123 and sk-abcdef1234567890 and Bearer abcdefghijklmnop1234 and AIzaSyA1234567890abcdefghijkl ' +
        'url=https://x.test/v1?key=abc123&other=1 x-api-key: sk-ant-api03-zzzzzzzzzzzz',
    );
    expect(line).not.toMatch(/my-super-secret|sk-abcdef|abcdefghijklmnop|AIzaSy|abc123|sk-ant/);
    expect(line).toContain('other=1');
  });
});

describe('encrypted storage', () => {
  it('never writes API keys, questions, answers or resume text to disk in plaintext', () => {
    const dbPath = join(dir, 't.db');
    const store = new Store(dbPath, new Vault(Buffer.alloc(32, 9)));
    store.setCredential('openai', 'sk-test-PLAINTEXT-KEY-99999');
    const s = store.createSession('s', 'live');
    store.addTurn({
      sessionId: s.id, question: 'UNIQUE-QUESTION-TEXT', answer: 'UNIQUE-ANSWER-TEXT', category: 'hr', language: 'en',
      format: 'short', model: 'm', provider: 'ollama', latencyMs: 5, firstTokenMs: 1,
    });
    store.addResume('r.pdf', { skills: ['UNIQUE-SKILL'], experience: [], projects: [], education: [], technologies: [], achievements: [] }, 'UNIQUE-RESUME-RAW');
    // read back OK
    expect(store.getCredential('openai')).toBe('sk-test-PLAINTEXT-KEY-99999');
    expect(store.listTurns(s.id)[0].question).toBe('UNIQUE-QUESTION-TEXT');
    expect(store.getActiveResume()?.profile.skills).toEqual(['UNIQUE-SKILL']);
    // checkpoint WAL then scan raw bytes
    store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    store.close();
    const raw = readFileSync(dbPath).toString('latin1');
    for (const needle of ['PLAINTEXT-KEY', 'UNIQUE-QUESTION', 'UNIQUE-ANSWER', 'UNIQUE-SKILL', 'UNIQUE-RESUME']) {
      expect(raw.includes(needle)).toBe(false);
    }
  });
  it('credentialInfo exposes only a hint', () => {
    const store = new Store(':memory:', new Vault(Buffer.alloc(32, 3)));
    store.setCredential('groq', 'gsk_1234567890abcdef');
    expect(store.credentialInfo('groq')).toEqual({ hasKey: true, hint: '••••cdef' });
    store.deleteCredential('groq');
    expect(store.credentialInfo('groq').hasKey).toBe(false);
  });
});
