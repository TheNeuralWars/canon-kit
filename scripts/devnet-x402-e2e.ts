/**
 * REAL x402 settlement on Solana DEVNET, zero cost:
 *   faucet SOL → self-minted test token "ckUSD-dev" (6 dp, no value) → canon-kit server with the
 *   official @x402/svm exact facilitator → agent pays with @x402/fetch → tx confirmed on devnet.
 * Never touches mainnet (genesis-hash guard), never prints secret keys.
 * Writes evidence/devnet-x402-e2e.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  address, appendTransactionMessageInstructions, createKeyPairSignerFromBytes, createSolanaRpc, createTransactionMessage,
  getBase64EncodedWireTransaction, lamports, pipe, setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners, getSignatureFromTransaction, type Instruction, type KeyPairSigner,
} from '@solana/kit';
import { getCreateAccountInstruction } from '@solana-program/system';
import { TOKEN_PROGRAM_ADDRESS, findAssociatedTokenPda, getCreateAssociatedTokenIdempotentInstruction, getInitializeMintInstruction, getMintSize, getMintToInstruction } from '@solana-program/token';
import { x402Client } from '@x402/core/client';
import { decodePaymentResponseHeader } from '@x402/core/http';
import { ExactSvmScheme } from '@x402/svm/exact/client';
import { wrapFetchWithPayment } from '@x402/fetch';
import { compileCanon } from '../src/checker/compile.js';
import { MockInference } from '../src/inference/mock.js';
import { ReadOnlyCanonFs } from '../src/policy/index.js';
import { loadCanonFile } from '../src/schema/index.js';
import { createCanonServer } from '../src/server/index.js';
import { DEFAULT_CANON, devnetRequirements } from '../src/server/config.js';
import { Paywall, SOLANA_DEVNET, assertDevnetRpc } from '../src/x402/index.js';
import { createDevnetSvmFacilitator } from '../src/x402/svm.js';
import { devnetKey, readState, writeState } from './devnet-keys.js';

const RPC_URL = process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com';
const PRICE = '2000'; // 0.002 ckUSD-dev
const ev: Record<string, unknown> = { at: new Date().toISOString(), rpc_host: new URL(RPC_URL).host, network: SOLANA_DEVNET, asset_note: 'self-minted devnet test token, no value', steps: [] as unknown[] };
const link = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
const step = (s: Record<string, unknown>) => {
  if (typeof s.signature === 'string') s.explorer = link(s.signature);
  (ev.steps as unknown[]).push(s);
  console.log(JSON.stringify(s));
};
const save = () => {
  mkdirSync('evidence', { recursive: true });
  writeFileSync('evidence/devnet-x402-e2e.json', JSON.stringify(ev, null, 2) + '\n');
};

ev.cluster = await assertDevnetRpc(RPC_URL);
const rpc = createSolanaRpc(RPC_URL);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function confirm(sig: string, label: string) {
  for (let i = 0; i < 60; i++) {
    const { value } = await rpc.getSignatureStatuses([sig as never]).send();
    const st = value[0];
    if (st?.err) throw new Error(`${label} failed: ${JSON.stringify(st.err)}`);
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return st.confirmationStatus;
    await sleep(1000);
  }
  throw new Error(`${label} not confirmed in 60s`);
}

async function send(feePayer: KeyPairSigner, ixs: Instruction[], label: string) {
  const { value: bh } = await rpc.getLatestBlockhash().send();
  const msg = pipe(createTransactionMessage({ version: 0 }), (m) => setTransactionMessageFeePayerSigner(feePayer, m), (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m), (m) => appendTransactionMessageInstructions(ixs, m));
  const tx = await signTransactionMessageWithSigners(msg);
  const sig = getSignatureFromTransaction(tx);
  await rpc.sendTransaction(getBase64EncodedWireTransaction(tx), { encoding: 'base64' }).send();
  const status = await confirm(sig, label);
  step({ step: label, signature: sig, status });
  return sig;
}

const fee = await createKeyPairSignerFromBytes(devnetKey('fee-payer').bytes);
const payer = await createKeyPairSignerFromBytes(devnetKey('payer').bytes);
const payTo = await createKeyPairSignerFromBytes(devnetKey('pay-to').bytes);
const mintSigner = await createKeyPairSignerFromBytes(devnetKey('mint').bytes);
ev.addresses = { fee_payer: fee.address, payer: payer.address, pay_to: payTo.address, mint: mintSigner.address };

// 1) faucet SOL for the fee payer (only if needed)
let bal = (await rpc.getBalance(fee.address).send()).value;
step({ step: 'fee_payer_balance', lamports: bal.toString() });
let funded = bal >= 200_000_000n;
if (!funded) {
  try {
    const sig = await rpc.requestAirdrop(fee.address, lamports(1_000_000_000n)).send();
    await confirm(sig, 'airdrop');
    step({ step: 'faucet_airdrop_1_SOL', signature: sig });
    funded = true;
  } catch (e) {
    ev.blocker = `devnet RPC faucet refused airdrop (${(e as Error).message.slice(0, 120)}). Fund ${fee.address} with devnet SOL via https://faucet.solana.com (needs a GitHub sign-in) and re-run.`;
    step({ step: 'faucet_airdrop_failed', error: ev.blocker });
  }
  bal = (await rpc.getBalance(fee.address).send()).value;
}
if (!funded) await unfundedInteropProbe();

/**
 * Without faucet SOL we can still prove protocol interop against the live chain:
 * the OFFICIAL @x402/svm client builds + signs a real exact-scheme payment for devnet USDC,
 * our Paywall pins it and hands it to the OFFICIAL facilitator, which verifies it against devnet.
 * Expected outcome: a clean verify rejection (unfunded accounts) and NO settlement.
 */
async function unfundedInteropProbe(): Promise<never> {
  const facilitator = await createDevnetSvmFacilitator({ feePayerSecretKey: devnetKey('fee-payer').bytes, rpcUrl: RPC_URL });
  const requirements = devnetRequirements({ payTo: payTo.address, feePayer: facilitator.feePayer, amount: PRICE });
  const pw = new Paywall({ facilitator, requirements, resource: { url: 'http://127.0.0.1/v1/canon/check', description: 'interop probe', mimeType: 'application/json' } });
  const challenge = pw.paymentRequired();
  step({ step: 'challenge_402', asset: requirements.asset, amount: requirements.amount, network: requirements.network });
  const client = new x402Client().register(SOLANA_DEVNET, new ExactSvmScheme(payer, { rpcUrl: RPC_URL }));
  let payload;
  try {
    payload = await client.createPaymentPayload(challenge.body);
    step({ step: 'official_client_built_signed_payment', x402Version: payload.x402Version, payload_keys: Object.keys(payload.payload), tx_base64_len: String((payload.payload as any).transaction ?? '').length });
  } catch (e) {
    step({ step: 'official_client_failed', error: (e as Error).message.slice(0, 200) });
  }
  if (payload) {
    const { encodePaymentSignatureHeader } = await import('@x402/core/http');
    const g = await pw.gate({ 'payment-signature': encodePaymentSignatureHeader(payload) }, 'probe');
    step({ step: 'paywall_gate_with_official_facilitator', kind: g.kind, status: (g as any).status ?? 200, reason: (g as any).body?.reason ?? null, message: String((g as any).body?.message ?? '').slice(0, 160) });
    ev.interop = g.kind === 'rejected' ? 'verify reached devnet and rejected the unfunded payment (expected); no settlement' : `unexpected: ${g.kind}`;
  }
  ev.result = 'BLOCKED_NO_FAUCET_SOL';
  save();
  process.exit(2);
}

// 2) test mint + ATAs + mint 10 ckUSD-dev to the payer (idempotent across runs)
const state = readState();
const [payerAta] = await findAssociatedTokenPda({ owner: payer.address, mint: mintSigner.address, tokenProgram: TOKEN_PROGRAM_ADDRESS });
const [payToAta] = await findAssociatedTokenPda({ owner: payTo.address, mint: mintSigner.address, tokenProgram: TOKEN_PROGRAM_ADDRESS });
if (state.mint !== mintSigner.address) {
  const space = BigInt(getMintSize());
  const rent = await rpc.getMinimumBalanceForRentExemption(space).send();
  await send(fee, [
    getCreateAccountInstruction({ payer: fee, newAccount: mintSigner, lamports: rent, space, programAddress: TOKEN_PROGRAM_ADDRESS }),
    getInitializeMintInstruction({ mint: mintSigner.address, decimals: 6, mintAuthority: fee.address }),
  ], 'create_test_mint');
  await send(fee, [
    getCreateAssociatedTokenIdempotentInstruction({ payer: fee, owner: payer.address, mint: mintSigner.address, ata: payerAta }),
    getCreateAssociatedTokenIdempotentInstruction({ payer: fee, owner: payTo.address, mint: mintSigner.address, ata: payToAta }),
    getMintToInstruction({ mint: mintSigner.address, token: payerAta, mintAuthority: fee, amount: 10_000_000n }),
  ], 'create_atas_and_mint_10');
  writeState({ ...state, mint: mintSigner.address });
}
const tokBal = async (ata: string) => (await rpc.getTokenAccountBalance(address(ata)).send()).value.amount;
const before = { payer: await tokBal(payerAta), pay_to: await tokBal(payToAta) };
step({ step: 'token_balances_before', ...before });

// 3) canon-kit server with the official exact SVM facilitator (in-process, devnet only)
const rawFacilitator = await createDevnetSvmFacilitator({ feePayerSecretKey: devnetKey('fee-payer').bytes, rpcUrl: RPC_URL });
const facilitator = {
  ...rawFacilitator,
  verify: async (p: any, r: any) => {
    const v = await rawFacilitator.verify(p, r);
    ev.facilitator_verify = v;
    step({ step: 'facilitator_verify', isValid: v.isValid, invalidReason: v.invalidReason ?? null, payer: v.payer ?? null });
    return v;
  },
  settle: async (p: any, r: any) => {
    const st = await rawFacilitator.settle(p, r);
    ev.facilitator_settle = st;
    step({ step: 'facilitator_settle', success: st.success, errorReason: st.errorReason ?? null, network: st.network, ...(st.transaction ? { signature: st.transaction } : {}) });
    return st;
  },
};
const requirements = devnetRequirements({ payTo: payTo.address, feePayer: rawFacilitator.feePayer, amount: PRICE, asset: mintSigner.address, decimals: 6 });
const canonFile = DEFAULT_CANON;
const server = createCanonServer({
  cc: compileCanon(loadCanonFile(canonFile)),
  inference: new MockInference(),
  paymentMode: 'devnet',
  fs: new ReadOnlyCanonFs(dirname(canonFile)),
  paywall: new Paywall({ facilitator, requirements, resource: { url: 'http://127.0.0.1/v1/canon/check', description: 'canon check (devnet)', mimeType: 'application/json' }, onEvent: (e) => step({ step: 'x402_' + e.type, ...(e.transaction ? { transaction: e.transaction } : {}), ...(e.reason ? { reason: e.reason } : {}) }) }),
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/canon/check`;

try {
  // 4) unpaid request → 402
  const body = JSON.stringify({ prompt: 'Ivo Marr crosses the Glass Harbor, the Tidelamp in his right hand.' });
  const r0 = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  step({ step: 'unpaid_request', status: r0.status, has_payment_required_header: !!r0.headers.get('payment-required') });

  ev.registry_registration = 'none: this e2e never touches the MPL Agent Registry';
  // 5) the agent pays with the official x402 client and retries automatically
  // spend control: allow ONLY our devnet test mint, capped at exactly the advertised price
  const client = x402Client.fromConfig({
    schemes: [{ network: SOLANA_DEVNET, client: new ExactSvmScheme(payer, { rpcUrl: RPC_URL }) }],
    spendControls: { allowedAssets: [{ network: SOLANA_DEVNET, asset: mintSigner.address, maxAmountPerPayment: PRICE }] },
  });
  let lastSig: string | null = null;
  const capturingFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const h = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (h.get('payment-signature')) lastSig = h.get('payment-signature');
    return fetch(input, init);
  }) as typeof fetch;
  const paidFetch = wrapFetchWithPayment(capturingFetch, client);
  const r1 = await paidFetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  const j1 = (await r1.json()) as any;
  const pr = r1.headers.get('payment-response');
  const settle = pr ? decodePaymentResponseHeader(pr) : null;
  step({ step: 'paid_request', status: r1.status, verdict: j1.report?.verdict, violations: j1.report?.violations?.map((v: any) => v.rule), settlement: settle });
  if (r1.status !== 200 || !settle?.success) throw new Error('paid request failed: ' + JSON.stringify(j1).slice(0, 300));
  const finality = await confirm(settle.transaction, 'x402_payment_tx');
  ev.x402_payment_signature = settle.transaction;
  ev.explorer = `https://explorer.solana.com/tx/${settle.transaction}?cluster=devnet`;
  const after = { payer: await tokBal(payerAta), pay_to: await tokBal(payToAta) };
  step({ step: 'token_balances_after', ...after, finality });
  ev.balance_delta_pay_to = (BigInt(after.pay_to) - BigInt(before.pay_to)).toString();
  if (ev.balance_delta_pay_to !== PRICE) throw new Error(`payTo delta ${ev.balance_delta_pay_to} != ${PRICE}`);
  // 6) replay the exact same payment: served from cache, no new tx, no balance change
  if (lastSig) {
    const r2 = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'payment-signature': lastSig }, body });
    const after2 = { payer: await tokBal(payerAta), pay_to: await tokBal(payToAta) };
    step({ step: 'replay_same_payment', status: r2.status, replay_header: r2.headers.get('x-canon-kit-replay'), balances: after2 });
    if (r2.status !== 200 || r2.headers.get('x-canon-kit-replay') !== '1' || after2.pay_to !== after.pay_to) throw new Error('replay check failed');
    const r3 = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'payment-signature': lastSig }, body: JSON.stringify({ prompt: 'A different scene.' }) });
    step({ step: 'reuse_for_different_request', status: r3.status });
    if (r3.status !== 409) throw new Error('reuse check failed');
  } else step({ step: 'replay_skipped', reason: 'payment header not captured' });
  ev.result = 'PASS';
} catch (e) {
  ev.result = 'FAIL';
  ev.error = (e as Error).message.slice(0, 400);
  console.error(ev.error);
} finally {
  server.close();
  save();
}
process.exit(ev.result === 'PASS' ? 0 : 1);
