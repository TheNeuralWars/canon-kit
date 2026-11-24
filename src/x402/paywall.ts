import type { FacilitatorClient } from '@x402/core/server';
import type { PaymentPayload, PaymentRequired, PaymentRequirements, SettleResponse } from '@x402/core/types';
import { decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentResponseHeader } from '@x402/core/http';
import { canonicalize, sha256Hex } from '../schema/hash.js';
import { assertNonMainnet } from './networks.js';
import { MemoryIdempotencyStore, type IdempotencyStore } from './store.js';

export const HEADER_PAYMENT_SIGNATURE = 'payment-signature';
export const HEADER_PAYMENT_REQUIRED = 'PAYMENT-REQUIRED';
export const HEADER_PAYMENT_RESPONSE = 'PAYMENT-RESPONSE';
export const MAX_PAYMENT_HEADER_BYTES = 16 * 1024;

export interface PaywallOptions {
  facilitator: FacilitatorClient;
  requirements: PaymentRequirements;
  resource: { url: string; description: string; mimeType: string };
  store?: IdempotencyStore;
  /** Called for audit logging; never receives raw payment headers. */
  onEvent?: (e: { type: string; paymentId?: string; reason?: string; transaction?: string }) => void;
}

export type GateResult =
  | { kind: 'payment_required'; status: 402; headers: Record<string, string>; body: PaymentRequired }
  | { kind: 'rejected'; status: 400 | 402 | 409 | 502; headers: Record<string, string>; body: { error: string; reason: string; message?: string } }
  | { kind: 'replay'; status: 200; headers: Record<string, string>; body: unknown; paymentId: string }
  | { kind: 'paid'; paymentId: string; settlement: SettleResponse; resumed: boolean; commit: (body: unknown) => Promise<Record<string, string>>; release: () => Promise<void> };

/** Fields of the accepted requirements that must match ours byte-for-byte (anti-downgrade). */
const PINNED: Array<keyof PaymentRequirements> = ['scheme', 'network', 'asset', 'amount', 'payTo', 'maxTimeoutSeconds'];

export function paymentIdOf(p: PaymentPayload): string {
  return 'pay_' + sha256Hex(canonicalize({ accepted: p.accepted, payload: p.payload }));
}

/**
 * x402 V2 paywall for a single priced resource. Transport-agnostic: give it the
 * request headers and a fingerprint of the request (e.g. sha256 of the body);
 * it returns what to send back. Flow per request:
 *   no header → 402 + PAYMENT-REQUIRED
 *   header    → decode → pin requirements → idempotency → facilitator.verify → facilitator.settle
 *             → (only after successful settlement) caller serves → commit() → PAYMENT-RESPONSE
 */
export class Paywall {
  readonly requirements: PaymentRequirements;
  private readonly store: IdempotencyStore;
  constructor(private readonly opts: PaywallOptions) {
    assertNonMainnet(opts.requirements.network);
    if (!/^\d+$/.test(opts.requirements.amount) || BigInt(opts.requirements.amount) <= 0n) throw new Error('requirements.amount must be a positive integer string (atomic units)');
    this.requirements = Object.freeze({ ...opts.requirements, extra: Object.freeze({ ...(opts.requirements.extra ?? {}) }) }) as PaymentRequirements;
    this.store = opts.store ?? new MemoryIdempotencyStore();
  }

  paymentRequired(error?: string): Extract<GateResult, { kind: 'payment_required' }> {
    const body: PaymentRequired = { x402Version: 2, ...(error ? { error } : {}), resource: this.opts.resource, accepts: [this.requirements] };
    return { kind: 'payment_required', status: 402, headers: { [HEADER_PAYMENT_REQUIRED]: encodePaymentRequiredHeader(body), 'cache-control': 'private, no-store' }, body };
  }

  private reject(status: 400 | 402 | 409 | 502, reason: string, message?: string): Extract<GateResult, { kind: 'rejected' }> {
    this.opts.onEvent?.({ type: 'rejected', reason });
    const headers: Record<string, string> = { 'cache-control': 'private, no-store' };
    if (status === 402) headers[HEADER_PAYMENT_REQUIRED] = encodePaymentRequiredHeader({ x402Version: 2, error: reason, resource: this.opts.resource, accepts: [this.requirements] });
    return { kind: 'rejected', status, headers, body: { error: 'payment_rejected', reason, ...(message ? { message } : {}) } };
  }

  async gate(headers: Record<string, string | string[] | undefined>, requestFingerprint: string): Promise<GateResult> {
    const raw = headers[HEADER_PAYMENT_SIGNATURE] ?? headers['PAYMENT-SIGNATURE'];
    if (raw === undefined) return this.paymentRequired();
    if (Array.isArray(raw)) return this.reject(400, 'multiple_payment_headers');
    if (raw.length > MAX_PAYMENT_HEADER_BYTES) return this.reject(400, 'payment_header_too_large');

    let payload: PaymentPayload;
    try {
      payload = decodePaymentSignatureHeader(raw);
    } catch {
      return this.reject(400, 'malformed_payment_header');
    }
    if (!payload || typeof payload !== 'object' || payload.x402Version !== 2) return this.reject(402, 'unsupported_x402_version');
    if (!payload.accepted || typeof payload.payload !== 'object' || payload.payload === null) return this.reject(400, 'malformed_payment_payload');
    for (const k of PINNED) {
      if (String(payload.accepted[k]) !== String(this.requirements[k])) return this.reject(402, 'requirements_mismatch', `accepted.${k} does not match the advertised requirement`);
    }
    const feePayer = this.requirements.extra?.feePayer;
    if (feePayer !== undefined && payload.accepted.extra?.feePayer !== feePayer) return this.reject(402, 'requirements_mismatch', 'accepted.extra.feePayer does not match');

    const paymentId = paymentIdOf(payload);
    const prior = await this.store.get(paymentId);
    if (prior && prior.requestFingerprint !== requestFingerprint) return this.reject(409, 'payment_already_used', 'this payment already paid for a different request');
    if (prior?.served) {
      this.opts.onEvent?.({ type: 'replay', paymentId });
      return { kind: 'replay', status: 200, headers: { [HEADER_PAYMENT_RESPONSE]: encodePaymentResponseHeader(this.toSettle(prior)), 'x-canon-kit-replay': '1' }, body: prior.response, paymentId };
    }
    if (!(await this.store.lock(paymentId))) return this.reject(409, 'payment_in_flight');
    const unlock = () => this.store.unlock(paymentId);

    try {
      let settlement: SettleResponse;
      if (prior) {
        // settled earlier but the handler never completed: resume without charging again
        settlement = this.toSettle(prior);
        this.opts.onEvent?.({ type: 'resumed', paymentId, transaction: settlement.transaction });
      } else {
        const v = await this.opts.facilitator.verify(payload, this.requirements);
        if (!v.isValid) {
          await unlock();
          return this.reject(402, v.invalidReason ?? 'invalid_payment', v.invalidMessage);
        }
        const s = await this.opts.facilitator.settle(payload, this.requirements);
        if (!s.success) {
          await unlock();
          return this.reject(402, s.errorReason ?? 'settlement_failed', s.errorMessage);
        }
        settlement = s;
        await this.store.put({ paymentId, requestFingerprint, settlement: { transaction: s.transaction, network: s.network, ...(s.payer ? { payer: s.payer } : {}), ...(s.amount ? { amount: s.amount } : {}) }, served: false, response: undefined, at: Date.now() });
        this.opts.onEvent?.({ type: 'settled', paymentId, transaction: s.transaction });
      }
      const commit = async (body: unknown) => {
        const rec = await this.store.get(paymentId);
        if (rec) await this.store.put({ ...rec, served: true, response: body });
        await unlock();
        return { [HEADER_PAYMENT_RESPONSE]: encodePaymentResponseHeader(settlement), 'cache-control': 'private, no-store' };
      };
      return { kind: 'paid', paymentId, settlement, resumed: !!prior, commit, release: unlock };
    } catch (e) {
      await unlock();
      return this.reject(502, 'facilitator_error', (e as Error).message.slice(0, 200));
    }
  }

  private toSettle(rec: { settlement: { transaction: string; network: string; payer?: string; amount?: string } }): SettleResponse {
    return { success: true, ...rec.settlement, network: rec.settlement.network as PaymentRequirements['network'] };
  }
}
