import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from '@x402/core/http';
import { x402HTTPClient } from '@x402/core/http';
import { x402Client } from '@x402/core/client';
import { Paywall, TestFacilitator, TestPayer, assertNonMainnet, assertDevnetRpc, SOLANA_MAINNET, SOLANA_DEVNET, SOLANA_TESTNET, ALLOWED_NETWORKS, MainnetBlockedError, paymentIdOf, MAX_PAYMENT_HEADER_BYTES, GENESIS } from '../src/x402/index.js';
import { testRequirements, devnetRequirements } from '../src/server/config.js';

const resource = { url: 'http://localhost/v1/canon/check', description: 't', mimeType: 'application/json' };
function setup(now = () => Math.floor(Date.now() / 1000)) {
  const fac = new TestFacilitator(now);
  const payer = new TestPayer();
  fac.fund(payer.publicKeyHex, 10_000n);
  const pw = new Paywall({ facilitator: fac, requirements: testRequirements('2000'), resource });
  return { fac, payer, pw, hdr: (p = payer.pay(pw.requirements)) => ({ 'payment-signature': encodePaymentSignatureHeader(p) }) };
}

describe('x402: network guard', () => {
  test('mainnet requirements are refused at construction', () => {
    assert.throws(() => new Paywall({ facilitator: new TestFacilitator(), requirements: { ...testRequirements(), network: SOLANA_MAINNET }, resource }), MainnetBlockedError);
  });
  for (const n of ['solana', 'solana-mainnet', 'eip155:8453', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', SOLANA_TESTNET, 'solana-testnet']) test(`assertNonMainnet rejects ${n}`, () => assert.throws(() => assertNonMainnet(n), MainnetBlockedError));
  test('allowlist is exactly devnet + offline test ledger (no testnet)', () => {
    assert.deepEqual([...ALLOWED_NETWORKS].sort(), ['canonkit:test', SOLANA_DEVNET].sort());
  });
  test('testnet requirements are refused at construction', () => {
    assert.throws(() => new Paywall({ facilitator: new TestFacilitator(), requirements: { ...testRequirements(), network: SOLANA_TESTNET }, resource }), /devnet only/);
  });
  test('devnet and test networks are allowed', () => {
    assert.doesNotThrow(() => assertNonMainnet(SOLANA_DEVNET));
    assert.doesNotThrow(() => assertNonMainnet('canonkit:test'));
  });
  const rpcStub = (genesis: string) => (async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: genesis }))) as typeof fetch;
  test('RPC genesis check: testnet RPC is refused', async () => {
    await assert.rejects(assertDevnetRpc('https://rpc.example', rpcStub(GENESIS.testnet + 'xyz')), /testnet — canon-kit v0 is devnet only/);
  });
  test('RPC genesis check: devnet ok, mainnet + unknown refused', async () => {
    assert.equal(await assertDevnetRpc('https://rpc.example', rpcStub(GENESIS.devnet)), 'devnet');
    await assert.rejects(assertDevnetRpc('https://rpc.example', rpcStub(GENESIS.mainnet + 'abc')), /mainnet-beta/);
    await assert.rejects(assertDevnetRpc('https://rpc.example', rpcStub('Zzzz')), /unknown genesis/);
  });
  test('amount must be a positive atomic integer', () => {
    assert.throws(() => new Paywall({ facilitator: new TestFacilitator(), requirements: testRequirements('0.002'), resource }), /positive integer/);
    assert.throws(() => new Paywall({ facilitator: new TestFacilitator(), requirements: testRequirements('0'), resource }), /positive integer/);
  });
  test('devnet requirements pin feePayer and default to devnet USDC', () => {
    const r = devnetRequirements({ payTo: 'P', feePayer: 'F' });
    assert.equal(r.network, SOLANA_DEVNET);
    assert.equal(r.extra.feePayer, 'F');
  });
});

describe('x402: 402 challenge', () => {
  test('no header → 402 with a PAYMENT-REQUIRED header the official client can parse', async () => {
    const { pw } = setup();
    const g = await pw.gate({}, 'req');
    assert.equal(g.kind, 'payment_required');
    const decoded = decodePaymentRequiredHeader((g as any).headers['PAYMENT-REQUIRED']);
    assert.equal(decoded.x402Version, 2);
    assert.deepEqual(decoded.accepts[0], pw.requirements);
    const client = new x402HTTPClient(new x402Client());
    const parsed = client.getPaymentRequiredResponse((n) => (g as any).headers[n.toUpperCase()] ?? (g as any).headers[n], (g as any).body);
    assert.equal(parsed.accepts[0]!.amount, '2000');
  });
  test('malformed header → 400', async () => {
    const g = (await setup().pw.gate({ 'payment-signature': '%%%not-base64%%%' }, 'r')) as any;
    assert.equal(g.status, 400);
    assert.equal(g.body.reason, 'malformed_payment_header');
  });
  test('oversized header → 400', async () => assert.equal(((await setup().pw.gate({ 'payment-signature': 'A'.repeat(MAX_PAYMENT_HEADER_BYTES + 1) }, 'r')) as any).body.reason, 'payment_header_too_large'));
  test('duplicated header → 400', async () => assert.equal(((await setup().pw.gate({ 'payment-signature': ['a', 'b'] }, 'r')) as any).body.reason, 'multiple_payment_headers'));
  test('x402 v1 payload → 402 unsupported version', async () => {
    const { pw, payer, hdr } = setup();
    const p = { ...payer.pay(pw.requirements), x402Version: 1 };
    assert.equal(((await pw.gate(hdr(p), 'r')) as any).body.reason, 'unsupported_x402_version');
  });
});

describe('x402: verify + settle', () => {
  test('happy path: verify → settle → commit returns PAYMENT-RESPONSE', async () => {
    const { pw, fac, payer, hdr } = setup();
    const g = await pw.gate(hdr(), 'req-1');
    assert.equal(g.kind, 'paid');
    const h = await (g as any).commit({ ok: 1 });
    const s = decodePaymentResponseHeader(h['PAYMENT-RESPONSE']);
    assert.equal(s.success, true);
    assert.match(s.transaction, /^test:/);
    assert.equal(fac.balanceOf(payer.publicKeyHex), 8000n);
  });
  test('downgrade attack: client lowers the amount → requirements_mismatch, nothing charged', async () => {
    const { pw, fac, payer, hdr } = setup();
    const cheap = payer.pay({ ...pw.requirements, amount: '1' });
    const g = await pw.gate(hdr(cheap), 'r');
    assert.equal((g as any).body.reason, 'requirements_mismatch');
    assert.equal(fac.settledCount, 0);
  });
  test('payTo swap is rejected', async () => {
    const { pw, payer, hdr } = setup();
    assert.equal(((await pw.gate(hdr(payer.pay({ ...pw.requirements, payTo: 'attacker' })), 'r')) as any).body.reason, 'requirements_mismatch');
  });
  test('tampered signature → invalid_signature', async () => {
    const { pw, payer, hdr } = setup();
    const p = payer.pay(pw.requirements) as any;
    p.payload.signature = Buffer.alloc(64, 1).toString('base64');
    assert.equal(((await pw.gate(hdr(p), 'r')) as any).body.reason, 'invalid_signature');
  });
  test('insufficient funds → 402', async () => {
    const { pw, hdr } = setup();
    const broke = new TestPayer();
    assert.equal(((await pw.gate(hdr(broke.pay(pw.requirements)), 'r')) as any).body.reason, 'insufficient_funds');
  });
  test('expired voucher → payment_expired', async () => {
    let t = 1_000_000;
    const { pw, payer, hdr } = setup(() => t);
    const p = payer.pay(pw.requirements, { now: t, validForSeconds: 30 });
    t += 31;
    assert.equal(((await pw.gate(hdr(p), 'r')) as any).body.reason, 'payment_expired');
  });
  test('nonce reuse in a fresh payload is caught by the facilitator (double-spend)', async () => {
    const { pw, payer, hdr } = setup();
    const a = payer.pay(pw.requirements, { nonce: 'ab'.repeat(16), validForSeconds: 60 });
    const g = await pw.gate(hdr(a), 'r1');
    await (g as any).commit({});
    const b = payer.pay(pw.requirements, { nonce: 'ab'.repeat(16), validForSeconds: 59 });
    assert.equal(((await pw.gate(hdr(b), 'r2')) as any).body.reason, 'nonce_already_used');
  });
  test('facilitator exception → 502, lock released', async () => {
    const { payer } = setup();
    const boom = new Paywall({ facilitator: { verify: async () => { throw new Error('rpc down'); }, settle: async () => { throw new Error('x'); }, getSupported: async () => ({ kinds: [], extensions: [], signers: {} }) }, requirements: testRequirements(), resource });
    const p = payer.pay(boom.requirements);
    const g1 = await boom.gate({ 'payment-signature': encodePaymentSignatureHeader(p) }, 'r');
    assert.equal(g1.kind === 'rejected' && g1.status, 502);
    const g2 = await boom.gate({ 'payment-signature': encodePaymentSignatureHeader(p) }, 'r');
    assert.equal((g2 as any).status, 502, 'second attempt is not stuck in_flight');
  });
});

describe('x402: idempotency + replay', () => {
  test('same payment + same request → cached replay, settled exactly once', async () => {
    const { pw, fac, payer, hdr } = setup();
    const p = payer.pay(pw.requirements);
    const g = await pw.gate(hdr(p), 'req-A');
    await (g as any).commit({ answer: 42 });
    const again = await pw.gate(hdr(p), 'req-A');
    assert.equal(again.kind, 'replay');
    assert.deepEqual((again as any).body, { answer: 42 });
    assert.equal(fac.settledCount, 1);
  });
  test('same payment reused for a different request → 409', async () => {
    const { pw, payer, hdr } = setup();
    const p = payer.pay(pw.requirements);
    await ((await pw.gate(hdr(p), 'req-A')) as any).commit({});
    const g = await pw.gate(hdr(p), 'req-B');
    assert.equal((g as any).status, 409);
    assert.equal((g as any).body.reason, 'payment_already_used');
  });
  test('concurrent use of one payment → one wins, the other gets payment_in_flight', async () => {
    const { pw, payer, hdr } = setup();
    const p = payer.pay(pw.requirements);
    const [a, b] = await Promise.all([pw.gate(hdr(p), 'r'), pw.gate(hdr(p), 'r')]);
    const kinds = [a.kind, b.kind].sort();
    assert.deepEqual(kinds, ['paid', 'rejected']);
    const rej = (a.kind === 'rejected' ? a : b) as any;
    assert.equal(rej.body.reason, 'payment_in_flight');
  });
  test('handler crash after settlement: retry resumes without charging twice', async () => {
    const { pw, fac, payer, hdr } = setup();
    const p = payer.pay(pw.requirements);
    const g1 = await pw.gate(hdr(p), 'r');
    assert.equal(g1.kind, 'paid');
    await (g1 as any).release(); // simulate handler failure
    const g2 = await pw.gate(hdr(p), 'r');
    assert.equal(g2.kind, 'paid');
    assert.equal((g2 as any).resumed, true);
    await (g2 as any).commit({ done: true });
    assert.equal(fac.settledCount, 1);
    assert.equal(fac.balanceOf(payer.publicKeyHex), 8000n);
  });
  test('paymentId is stable for the same payload and differs across payloads', () => {
    const { pw, payer } = setup();
    const p = payer.pay(pw.requirements);
    assert.equal(paymentIdOf(p), paymentIdOf(structuredClone(p)));
    assert.notEqual(paymentIdOf(p), paymentIdOf(payer.pay(pw.requirements)));
  });
});
