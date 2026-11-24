import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PaymentRequirements } from '@x402/core/types';
import { CANONKIT_TEST, SOLANA_DEVNET } from '../x402/networks.js';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_CANON = resolve(REPO_ROOT, 'examples/lantern-accord/canon.json');
/** USDC on Solana devnet (Circle). */
export const USDC_DEVNET_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';

/**
 * Loads a devnet keypair (Solana CLI JSON array of 64 bytes). Refuses files
 * inside the repository and files readable by group/others, so a key can
 * neither be committed by accident nor leaked through permissions.
 * The key bytes are never logged.
 */
export function loadDevnetKeypair(path: string): Uint8Array {
  const abs = resolve(path);
  const rel = relative(REPO_ROOT, abs);
  if (!rel.startsWith('..') && !isAbsolute(rel)) throw new Error('refusing a keypair stored inside the repository');
  const st = statSync(abs);
  if ((st.mode & 0o077) !== 0) throw new Error(`keypair file permissions too open (${(st.mode & 0o777).toString(8)}); chmod 600`);
  const arr = JSON.parse(readFileSync(abs, 'utf8')) as unknown;
  if (!Array.isArray(arr) || arr.length !== 64 || !arr.every((n) => Number.isInteger(n) && n >= 0 && n < 256)) throw new Error('keypair file must be a JSON array of 64 bytes');
  return Uint8Array.from(arr as number[]);
}

export function testRequirements(amount = '2000'): PaymentRequirements {
  return { scheme: 'exact', network: CANONKIT_TEST, asset: 'TEST-USDC', amount, payTo: 'canonkit-test-treasury', maxTimeoutSeconds: 120, extra: { decimals: 6, note: 'offline test ledger, no value' } };
}

export function devnetRequirements(opts: { payTo: string; feePayer: string; amount?: string; asset?: string; decimals?: number }): PaymentRequirements {
  return {
    scheme: 'exact',
    network: SOLANA_DEVNET,
    asset: opts.asset ?? USDC_DEVNET_MINT,
    amount: opts.amount ?? '2000',
    payTo: opts.payTo,
    maxTimeoutSeconds: 120,
    extra: { feePayer: opts.feePayer, decimals: opts.decimals ?? 6 },
  };
}
