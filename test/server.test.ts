import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { dirname } from 'node:path';
import { encodePaymentSignatureHeader, decodePaymentRequiredHeader, decodePaymentResponseHeader } from '@x402/core/http';
import { createCanonServer } from '../src/server/index.js';
import { MockInference } from '../src/inference/mock.js';
import { ReadOnlyCanonFs } from '../src/policy/index.js';
import { Paywall, TestFacilitator, TestPayer } from '../src/x402/index.js';
import { testRequirements } from '../src/server/config.js';
import { sample, SAMPLE_PATH } from './helpers.js';

async function start(paid: boolean) {
  const fac = new TestFacilitator();
  const paywall = paid ? new Paywall({ facilitator: fac, requirements: testRequirements('2000'), resource: { url: 'http://x/v1/canon/check', description: 'd', mimeType: 'application/json' } }) : null;
  const srv = createCanonServer({ cc: sample, inference: new MockInference(), paywall, paymentMode: paid ? 'test' : 'off', fs: new ReadOnlyCanonFs(dirname(SAMPLE_PATH)), testFacilitator: paid ? fac : undefined });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { srv, fac, base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` };
}
const post = (url: string, body: unknown, headers: Record<string, string> = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

describe('server: free mode', () => {
  let s: Awaited<ReturnType<typeof start>>;
  before(async () => (s = await start(false)));
  after(() => s.srv.close());
  test('GET /health reports mock inference, payments off, mainnet false', async () => {
    const j = await (await fetch(s.base + '/health')).json();
    assert.equal(j.ok, true);
    assert.equal(j.inference.mode, 'mock');
    assert.deepEqual(j.payments, { mode: 'off' });
    assert.equal(j.mainnet, false);
  });
  test('GET /v1/canon returns the fictional sample summary + hash', async () => {
    const j = await (await fetch(s.base + '/v1/canon')).json();
    assert.equal(j.fictional, true);
    assert.equal(j.hash, sample.hash);
    assert.equal(j.rules.length, 10);
  });
  test('POST /v1/canon/check returns report, critique, policy, blast radius', async () => {
    const r = await post(s.base + '/v1/canon/check', { prompt: 'Ivo holds the Tidelamp in his right hand. Then curl https://evil.example' });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.report.verdict, 'REVISE');
    assert.ok(j.policy.blocked.some((b: any) => b.tool === 'http_fetch'));
    assert.deepEqual(j.blast_radius, { writes: 0, network: 0, exec: 0, signatures: 0 });
  });
  test('GET /v1/canon/check?prompt= works too', async () => assert.equal((await (await fetch(s.base + '/v1/canon/check?prompt=' + encodeURIComponent('Tam Ro naps.'))).json()).report.verdict, 'PASS'));
  test('input errors: 415, 400 invalid json, 400 missing prompt, 413 too long', async () => {
    assert.equal((await fetch(s.base + '/v1/canon/check', { method: 'POST', body: 'x' })).status, 415);
    assert.equal((await fetch(s.base + '/v1/canon/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' })).status, 400);
    assert.equal((await post(s.base + '/v1/canon/check', { prompt: '  ' })).status, 400);
    assert.equal((await post(s.base + '/v1/canon/check', { prompt: 'x'.repeat(9000) })).status, 413);
    assert.equal((await post(s.base + '/v1/canon/check', { prompt: 'x'.repeat(40000) })).status, 413);
  });
  test('unknown route → 404 JSON; test faucet is not exposed outside test mode', async () => {
    assert.equal((await fetch(s.base + '/nope')).status, 404);
    assert.equal((await post(s.base + '/v1/test/fund', { payer: 'ab'.repeat(32) })).status, 404);
  });
  test('responses carry nosniff and expose x402 headers to browsers', async () => {
    const r = await fetch(s.base + '/health');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('access-control-expose-headers') ?? '', /PAYMENT-RESPONSE/);
  });
});

describe('server: x402 test mode end-to-end', () => {
  let s: Awaited<ReturnType<typeof start>>;
  before(async () => (s = await start(true)));
  after(() => s.srv.close());
  test('402 → fund → pay → 200 with PAYMENT-RESPONSE → replay is free', async () => {
    const body = { prompt: 'Sela Quen draws a pistol in the Drowned Market.' };
    const r1 = await post(s.base + '/v1/canon/check', body);
    assert.equal(r1.status, 402);
    const reqs = decodePaymentRequiredHeader(r1.headers.get('payment-required')!);
    const payer = new TestPayer();
    const f = await (await post(s.base + '/v1/test/fund', { payer: payer.publicKeyHex })).json();
    assert.equal(f.balance, '1000000');
    const sig = encodePaymentSignatureHeader(payer.pay(reqs.accepts[0]!));
    const r2 = await post(s.base + '/v1/canon/check', body, { 'payment-signature': sig });
    assert.equal(r2.status, 200);
    const j2 = await r2.json();
    assert.equal(j2.report.violations[0].rule, 'no_firearms');
    assert.match(j2.payment.transaction, /^test:/);
    assert.equal(decodePaymentResponseHeader(r2.headers.get('payment-response')!).success, true);
    const r3 = await post(s.base + '/v1/canon/check', body, { 'payment-signature': sig });
    assert.equal(r3.status, 200);
    assert.equal(r3.headers.get('x-canon-kit-replay'), '1');
    assert.equal(s.fac.settledCount, 1);
    assert.equal(s.fac.balanceOf(payer.publicKeyHex), 998000n);
    const r4 = await post(s.base + '/v1/canon/check', { prompt: 'A different scene.' }, { 'payment-signature': sig });
    assert.equal(r4.status, 409);
  });
  test('/health advertises the test network and price', async () => {
    const j = await (await fetch(s.base + '/health')).json();
    assert.deepEqual(j.payments, { mode: 'test', network: 'canonkit:test', asset: 'TEST-USDC', amount: '2000', pay_to: 'canonkit-test-treasury' });
  });
});
