import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from 'node:crypto';
import type { FacilitatorClient } from '@x402/core/server';
import type { PaymentPayload, PaymentRequirements, SettleResponse, SupportedResponse, VerifyResponse } from '@x402/core/types';
import { canonicalize, sha256Hex } from '../schema/hash.js';
import { CANONKIT_TEST } from './networks.js';

/**
 * OFFLINE test facilitator for the `canonkit:test` network. NOT a blockchain:
 * a signed ed25519 voucher + an in-memory ledger, so the whole x402 flow
 * (402 → pay → verify → settle → serve, replay, expiry, double-spend) can be
 * exercised in CI with zero network and zero cost. Every settlement it returns
 * is prefixed `test:` so it can never be mistaken for a chain transaction.
 */
export interface TestVoucher {
  payer: string; // hex raw ed25519 public key (32 bytes)
  nonce: string; // hex, 16 bytes
  validBefore: number; // unix seconds
  signature: string; // base64 over canonical message
}

export function voucherMessage(req: PaymentRequirements, v: Omit<TestVoucher, 'signature'>): Buffer {
  const pinned = { scheme: req.scheme, network: req.network, asset: req.asset, amount: req.amount, payTo: req.payTo, maxTimeoutSeconds: req.maxTimeoutSeconds };
  return Buffer.from(canonicalize({ domain: 'canon-kit/test-voucher@1', accepted: pinned, payer: v.payer, nonce: v.nonce, validBefore: v.validBefore }));
}

function pubFromHex(hex: string): KeyObject {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('bad payer key');
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(hex, 'hex').toString('base64url') }, format: 'jwk' });
}

export class TestFacilitator implements FacilitatorClient {
  private readonly balances = new Map<string, bigint>();
  private readonly usedNonces = new Set<string>();
  private settlements = 0;
  constructor(private readonly now: () => number = () => Math.floor(Date.now() / 1000)) {}

  fund(payerHex: string, amount: bigint) {
    this.balances.set(payerHex, (this.balances.get(payerHex) ?? 0n) + amount);
  }
  balanceOf(payerHex: string): bigint {
    return this.balances.get(payerHex) ?? 0n;
  }
  get settledCount() {
    return this.settlements;
  }

  async verify(p: PaymentPayload, req: PaymentRequirements): Promise<VerifyResponse> {
    const v = p.payload as unknown as TestVoucher;
    const bad = (invalidReason: string, payer?: string): VerifyResponse => ({ isValid: false, invalidReason, ...(payer ? { payer } : {}) });
    if (req.network !== CANONKIT_TEST || p.accepted?.network !== CANONKIT_TEST) return bad('unsupported_network');
    if (req.scheme !== 'exact') return bad('unsupported_scheme');
    if (!v || typeof v.payer !== 'string' || typeof v.nonce !== 'string' || typeof v.signature !== 'string' || typeof v.validBefore !== 'number') return bad('invalid_payload');
    if (!/^[0-9a-f]{32}$/.test(v.nonce)) return bad('invalid_nonce', v.payer);
    if (v.validBefore <= this.now()) return bad('payment_expired', v.payer);
    if (v.validBefore > this.now() + req.maxTimeoutSeconds) return bad('validity_window_too_long', v.payer);
    let ok = false;
    try {
      ok = verify(null, voucherMessage(req, v), pubFromHex(v.payer), Buffer.from(v.signature, 'base64'));
    } catch {
      return bad('invalid_signature', v.payer);
    }
    if (!ok) return bad('invalid_signature', v.payer);
    if (this.usedNonces.has(v.payer + ':' + v.nonce)) return bad('nonce_already_used', v.payer);
    if (this.balanceOf(v.payer) < BigInt(req.amount)) return bad('insufficient_funds', v.payer);
    return { isValid: true, payer: v.payer };
  }

  async settle(p: PaymentPayload, req: PaymentRequirements): Promise<SettleResponse> {
    const r = await this.verify(p, req);
    if (!r.isValid) return { success: false, errorReason: r.invalidReason, transaction: '', network: req.network, ...(r.payer ? { payer: r.payer } : {}) };
    const v = p.payload as unknown as TestVoucher;
    this.usedNonces.add(v.payer + ':' + v.nonce);
    this.balances.set(v.payer, this.balanceOf(v.payer) - BigInt(req.amount));
    this.settlements++;
    return { success: true, transaction: 'test:' + sha256Hex(v.signature).slice(0, 48), network: req.network, payer: v.payer, amount: req.amount };
  }

  async getSupported(): Promise<SupportedResponse> {
    return { kinds: [{ x402Version: 2, scheme: 'exact', network: CANONKIT_TEST }], extensions: [], signers: {} };
  }
}

/** Client side of the test network: an ed25519 key that signs vouchers. Keys live in memory only. */
export class TestPayer {
  readonly publicKeyHex: string;
  private readonly priv: KeyObject;
  constructor(seed?: Uint8Array) {
    if (seed) {
      if (seed.length !== 32) throw new Error('seed must be 32 bytes');
      this.priv = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seed)]), format: 'der', type: 'pkcs8' });
    } else {
      this.priv = generateKeyPairSync('ed25519').privateKey;
    }
    const jwk = createPublicKey(this.priv).export({ format: 'jwk' }) as { x: string };
    this.publicKeyHex = Buffer.from(jwk.x, 'base64url').toString('hex');
  }

  pay(req: PaymentRequirements, opts: { validForSeconds?: number; nonce?: string; now?: number } = {}): PaymentPayload {
    const now = opts.now ?? Math.floor(Date.now() / 1000);
    const base = { payer: this.publicKeyHex, nonce: opts.nonce ?? randomBytes(16).toString('hex'), validBefore: now + Math.min(opts.validForSeconds ?? 60, req.maxTimeoutSeconds) };
    const signature = sign(null, voucherMessage(req, base), this.priv).toString('base64');
    return { x402Version: 2, accepted: req, payload: { ...base, signature } };
  }
}
