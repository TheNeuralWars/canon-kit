/**
 * Throwaway DEVNET keypairs for canon-kit scripts. Stored OUTSIDE the repo
 * (set CANON_KIT_KEY_DIR, defaults to ~/.canon-kit/devnet-keys; paths inside
 * REPO_ROOT such as ./.keys are refused before any directory or file is created),
 * dir 0700 / files 0600. Secret bytes are never printed — only public addresses.
 * These keys only ever hold faucet SOL and a self-minted test token (no value).
 */
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { REPO_ROOT, loadDevnetKeypair } from '../src/server/config.js';

function resolveKeyDir(raw?: string): string {
  if (!raw) return join(homedir(), '.canon-kit', 'devnet-keys');
  if (raw === '~') return homedir();
  if (raw.startsWith('~/')) return join(homedir(), raw.slice(2));
  return resolve(raw);
}

export function assertKeyDirOutsideRepo(dir: string): string {
  const abs = resolve(dir);
  const rel = relative(REPO_ROOT, abs);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error('refusing a keypair directory inside the repository; set CANON_KIT_KEY_DIR outside the repo');
  }
  return abs;
}

export const KEY_DIR = resolveKeyDir(process.env.CANON_KIT_KEY_DIR);

function ensureKeyDir(): string {
  const dir = assertKeyDirOutsideRepo(KEY_DIR);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  return dir;
}

function fresh64(): Uint8Array {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const d = Buffer.from((privateKey.export({ format: 'jwk' }) as { d: string }).d, 'base64url');
  const x = Buffer.from((publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url');
  return Uint8Array.from(Buffer.concat([d, x]));
}

export function devnetKey(name: 'fee-payer' | 'payer' | 'pay-to' | 'mint'): { path: string; bytes: Uint8Array } {
  const dir = ensureKeyDir();
  const path = join(dir, `devnet-${name}.json`);
  if (!existsSync(path)) {
    writeFileSync(path, JSON.stringify([...fresh64()]), { mode: 0o600 });
  }
  return { path, bytes: loadDevnetKeypair(path) };
}

export function readState(): Record<string, string> {
  const dir = assertKeyDirOutsideRepo(KEY_DIR);
  const p = join(dir, 'state.json');
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
}
export function writeState(s: Record<string, string>) {
  const dir = ensureKeyDir();
  writeFileSync(join(dir, 'state.json'), JSON.stringify(s, null, 2), { mode: 0o600 });
}
