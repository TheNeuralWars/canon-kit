/**
 * Demo agent for PAYMENT_MODE=test (offline ledger, no chain, no value):
 *   POST /v1/canon/check → 402 → fund test payer → sign voucher → retry → report + PAYMENT-RESPONSE → replay.
 * Usage: BASE=http://127.0.0.1:8787 npx tsx scripts/demo-agent-test.ts "<scene prompt>"
 */
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from '@x402/core/http';
import { TestPayer } from '../src/x402/test-facilitator.js';

const base = process.env.BASE ?? 'http://127.0.0.1:8787';
const prompt = process.argv.slice(2).join(' ') || 'Ivo Marr crosses the Glass Harbor, the Tidelamp in his right hand. A pistol gleams.';
const body = JSON.stringify({ prompt });
const post = (h: Record<string, string> = {}) => fetch(base + '/v1/canon/check', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body });

const r0 = await post();
console.log(`1) unpaid → HTTP ${r0.status}`);
const req = decodePaymentRequiredHeader(r0.headers.get('payment-required')!).accepts[0]!;
console.log(`   PAYMENT-REQUIRED: ${req.amount} ${req.asset} on ${req.network} → ${req.payTo}`);
const payer = new TestPayer();
await fetch(base + '/v1/test/fund', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ payer: payer.publicKeyHex }) });
console.log(`2) funded test payer ${payer.publicKeyHex.slice(0, 12)}… on the offline ledger`);
const sig = encodePaymentSignatureHeader(payer.pay(req));
const r1 = await post({ 'payment-signature': sig });
const j = (await r1.json()) as any;
const s = decodePaymentResponseHeader(r1.headers.get('payment-response')!);
console.log(`3) paid → HTTP ${r1.status} · settlement ${s.transaction} · verdict ${j.report.verdict}`);
for (const v of j.report.violations) console.log(`   [${v.severity}] ${v.rule}: "${v.evidence_span.text}"`);
console.log('   critique:', j.critique.text.split('\n')[0], `(${j.critique.mode}, live=${j.critique.live})`);
const r2 = await post({ 'payment-signature': sig });
console.log(`4) same payment again → HTTP ${r2.status} replay=${r2.headers.get('x-canon-kit-replay')} (no second charge)`);
const r3 = await fetch(base + '/v1/canon/check', { method: 'POST', headers: { 'content-type': 'application/json', 'payment-signature': sig }, body: JSON.stringify({ prompt: 'a different scene' }) });
const j3 = (await r3.json()) as any;
console.log(`5) same payment, different request → HTTP ${r3.status} ${j3.reason ?? ""}`);
