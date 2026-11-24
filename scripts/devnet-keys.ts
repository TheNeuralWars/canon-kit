/**
 * Throwaway DEVNET keypairs for canon-kit scripts. Stored OUTSIDE the repo
 * (default /data/work/.canon-kit-devnet-keys, override CANON_KIT_KEY_DIR),
 * dir 0700 / files 0600. Secret bytes are never printed — only public addresses.
 * These keys only ever hold faucet SOL and a self-minted test token (no value).
 */
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadDevnetKeypair } from '../src/server/config.js';

export const KEY_DIR = process.env.CANON_KIT_KEY_DIR ?? '/data/work/.canon-kit-devnet-keys';

function fresh64(): Uint8Array {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const d = Buffer.from((privateKey.export({ format: 'jwk' }) as { d: string }).d, 'base64url');
  const x = Buffer.from((publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url');
  return Uint8Array.from(Buffer.concat([d, x]));
}

export function devnetKey(name: 'fee-payer' | 'payer' | 'pay-to' | 'mint'): { path: string; bytes: Uint8Array } {
  if (!existsSync(KEY_DIR)) mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 });
  chmodSync(KEY_DIR, 0o700);
  const path = join(KEY_DIR, `devnet-${name}.json`);
  if (!existsSync(path)) {
    writeFileSync(path, JSON.stringify([...fresh64()]), { mode: 0o600 });
  }
  return { path, bytes: loadDevnetKeypair(path) };
}

export function readState(): Record<string, string> {
  const p = join(KEY_DIR, 'state.json');
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
}
export function writeState(s: Record<string, string>) {
  writeFileSync(join(KEY_DIR, 'state.json'), JSON.stringify(s, null, 2), { mode: 0o600 });
}
