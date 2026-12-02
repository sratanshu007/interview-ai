import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Subset of Electron's `safeStorage` that the vault needs (injectable for tests). */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(cipher: Buffer): string;
}

export type KeyKind = 'os-keychain' | 'file-key';

export interface MasterKey {
  key: Buffer;
  kind: KeyKind;
}

const KEY_FILE = 'master.key';

/**
 * Loads (or creates) the 256-bit master key.
 *  - With an OS keychain (macOS Keychain, Windows DPAPI, Linux libsecret/kwallet) the key file
 *    only contains the key encrypted by the OS, so it is useless on any other account/machine.
 *  - Without a keychain (headless Linux) the key is stored with 0600 permissions. This protects
 *    against other local users but not against malware running as you - documented in README.
 */
export function loadOrCreateMasterKey(dataDir: string, safe: SafeStorageLike | null): MasterKey {
  const file = join(dataDir, KEY_FILE);
  mkdirSync(dirname(file), { recursive: true });
  const osAvailable = !!safe && safe.isEncryptionAvailable();

  if (existsSync(file)) {
    const raw = readFileSync(file, 'utf8').trim();
    if (raw.startsWith('os:')) {
      if (!safe || !osAvailable) {
        throw new Error('The encryption key is protected by the OS keychain, which is not available right now.');
      }
      const key = Buffer.from(safe.decryptString(Buffer.from(raw.slice(3), 'base64')), 'base64');
      if (key.length !== 32) throw new Error('Corrupt master key');
      return { key, kind: 'os-keychain' };
    }
    if (raw.startsWith('file:')) {
      const key = Buffer.from(raw.slice(5), 'base64');
      if (key.length !== 32) throw new Error('Corrupt master key');
      return { key, kind: 'file-key' };
    }
    throw new Error('Unrecognised master key format');
  }

  const key = randomBytes(32);
  if (osAvailable && safe) {
    writeFileSync(file, 'os:' + safe.encryptString(key.toString('base64')).toString('base64'), { mode: 0o600 });
  } else {
    writeFileSync(file, 'file:' + key.toString('base64'), { mode: 0o600 });
  }
  try {
    chmodSync(file, 0o600);
  } catch {
    /* not supported on some filesystems */
  }
  return { key, kind: osAvailable ? 'os-keychain' : 'file-key' };
}

/** AES-256-GCM authenticated encryption for values stored in SQLite. */
export class Vault {
  constructor(private readonly key: Buffer) {
    if (key.length !== 32) throw new Error('Vault key must be 32 bytes');
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return 'v1:' + Buffer.concat([iv, tag, enc]).toString('base64');
  }

  decrypt(blob: string): string {
    if (!blob.startsWith('v1:')) throw new Error('Unsupported ciphertext');
    const buf = Buffer.from(blob.slice(3), 'base64');
    if (buf.length < 29) throw new Error('Ciphertext too short');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const data = buf.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }
}
