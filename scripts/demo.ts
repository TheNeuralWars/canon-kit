/**
 * One-command offline x402 v2 end-to-end demo (PAYMENT_MODE=test, ephemeral port, zero cost).
 * Exercises: 402 unpaid -> 200 paid REVISE + violations + report_hash -> 200 cached replay -> 409 cross-request reuse.
 */
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from '@x402/core/http';
import { compileCanon } from '../src/checker/compile.js';
import { MockInference } from '../src/inference/mock.js';
import { ReadOnlyCanonFs } from '../src/policy/index.js';
import { loadCanonFile } from '../src/schema/index.js';
import { DEFAULT_CANON, REPO_ROOT, loadDevnetKeypair, testRequirements } from '../src/server/config.js';
import { VERSION, createCanonServer } from '../src/server/index.js';
import { Paywall, TestFacilitator, TestPayer } from '../src/x402/index.js';
import { assertKeyDirOutsideRepo } from './devnet-keys.js';

const SCENE = 'Ivo raises the Tidelamp in his right hand. A pistol gleams.';
const OTHER_SCENE = 'Tam Ro naps in the Spire of Hours.';

// Pin key-directory containment invariants offline (zero files written)
assert.throws(() => assertKeyDirOutsideRepo(REPO_ROOT), /inside the repository/);
assert.throws(() => assertKeyDirOutsideRepo(join(REPO_ROOT, '.keys')), /inside the repository/);
assert.throws(() => loadDevnetKeypair(join(REPO_ROOT, '.keys', 'devnet-payer.json')), /inside the repository/);
assert.equal(assertKeyDirOutsideRepo(join(homedir(), '.canon-kit', 'devnet-keys')), join(homedir(), '.canon-kit', 'devnet-keys'));
assert.equal(assertKeyDirOutsideRepo(`${REPO_ROOT}-outside`), `${REPO_ROOT}-outside`);

const cc = compileCanon(loadCanonFile(DEFAULT_CANON));
const facilitator = new TestFacilitator();
const resource = { url: 'http://127.0.0.1:0/v1/canon/check', description: 'Deterministic canon continuity check', mimeType: 'application/json' };
const paywall = new Paywall({ facilitator, requirements: testRequirements('2000'), resource });
const server = createCanonServer({
  cc,
  inference: new MockInference(),
  paywall,
  paymentMode: 'test',
  fs: new ReadOnlyCanonFs(dirname(DEFAULT_CANON)),
  testFacilitator: facilitator,
});

try {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  resource.url = `${base}/v1/canon/check`;

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

  console.log(`canon-kit v${VERSION} demo — PAYMENT_MODE=test on ${base}`);
  console.log(`canon: ${cc.canon.id} (${cc.hash})`);
  console.log(`scene: "${SCENE}"\n`);

  // 1) Unpaid POST -> 402 + PAYMENT-REQUIRED
  const r1 = await post('/v1/canon/check', { prompt: SCENE });
  const prHeader = r1.headers.get('payment-required');
  assert.equal(r1.status, 402);
  assert.ok(prHeader, 'expected PAYMENT-REQUIRED header');
  const decoded = decodePaymentRequiredHeader(prHeader);
  assert.equal(decoded.resource?.url, `${base}/v1/canon/check`);
  assert.equal(decoded.accepts.length, 1);
  const req = decoded.accepts[0];
  assert.ok(req, 'expected payment requirement');
  console.log(`1) POST /v1/canon/check (no payment) -> HTTP ${r1.status}`);
  console.log(`   PAYMENT-REQUIRED: amount=${req.amount} asset=${req.asset} network=${req.network} payTo=${req.payTo}\n`);

  // 2) Fund test payer & POST with valid PAYMENT-SIGNATURE -> 200 + REVISE + violations + report_hash
  const payer = new TestPayer();
  const fundRes = await post('/v1/test/fund', { payer: payer.publicKeyHex });
  assert.equal(fundRes.status, 200);
  const sig = encodePaymentSignatureHeader(payer.pay(req));

  const r2 = await post('/v1/canon/check', { prompt: SCENE }, { 'payment-signature': sig });
  assert.equal(r2.status, 200);
  const respHeader = r2.headers.get('payment-response');
  assert.ok(respHeader, 'expected PAYMENT-RESPONSE header');
  const settlement = decodePaymentResponseHeader(respHeader);
  assert.equal(settlement.success, true);
  const j2 = (await r2.json()) as {
    report: { verdict: string; blocking: boolean; report_hash: string; violations: Array<{ rule: string; severity: string; fix?: string; evidence_span: { text: string } }> };
    critique: { text: string; mode: string; live: boolean };
  };
  assert.equal(j2.report.verdict, 'REVISE');
  assert.equal(j2.report.blocking, true);
  assert.deepEqual(j2.report.violations.map((v) => v.rule), ['tidelamp_left_hand', 'no_firearms']);
  assert.match(j2.report.report_hash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(j2.critique.mode, 'mock');
  console.log(`2) POST /v1/canon/check (with PAYMENT-SIGNATURE) -> HTTP ${r2.status}`);
  console.log(`   PAYMENT-RESPONSE: success=${settlement.success} voucher=${settlement.transaction} (offline test ledger)`);
  console.log(`   verdict: ${j2.report.verdict} (blocking=${j2.report.blocking})`);
  console.log(`   report_hash: ${j2.report.report_hash}`);
  for (const v of j2.report.violations) {
    console.log(`   violation: [${v.severity}] ${v.rule} -> "${v.evidence_span.text}"`);
  }
  console.log('');

  // 3) Replay same payment + same prompt -> 200 cached (no double charge)
  const balAfterFirst = facilitator.balanceOf(payer.publicKeyHex);
  const r3 = await post('/v1/canon/check', { prompt: SCENE }, { 'payment-signature': sig });
  assert.equal(r3.status, 200);
  assert.equal(r3.headers.get('x-canon-kit-replay'), '1');
  const j3 = (await r3.json()) as typeof j2;
  assert.equal(j3.report.report_hash, j2.report.report_hash);
  assert.equal(facilitator.settledCount, 1);
  assert.equal(facilitator.balanceOf(payer.publicKeyHex), balAfterFirst);
  console.log(`3) Replay same payment + same prompt -> HTTP ${r3.status} (x-canon-kit-replay=${r3.headers.get('x-canon-kit-replay')}, settlements=${facilitator.settledCount}, balance=${balAfterFirst} — cached, no double charge)\n`);

  // 4) Reuse same payment with a different prompt -> 409 rejected (balance & settlements unchanged)
  const r4 = await post('/v1/canon/check', { prompt: OTHER_SCENE }, { 'payment-signature': sig });
  const j4 = (await r4.json()) as { error?: string; reason?: string };
  assert.equal(r4.status, 409);
  assert.equal(j4.reason, 'payment_already_used');
  assert.equal(facilitator.settledCount, 1);
  assert.equal(facilitator.balanceOf(payer.publicKeyHex), balAfterFirst);
  console.log(`4) Reuse same payment on different prompt -> HTTP ${r4.status} (reason=${j4.reason}, settlements=${facilitator.settledCount})\n`);
  console.log('Demo complete: all 4 x402 + deterministic canon checks verified.');
} finally {
  server.closeAllConnections();
  if (server.listening) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
