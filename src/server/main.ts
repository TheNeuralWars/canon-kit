import { compileCanon } from '../checker/compile.js';
import { createInferenceFromEnv } from '../inference/index.js';
import { ReadOnlyCanonFs } from '../policy/index.js';
import { loadCanonFile } from '../schema/index.js';
import { Paywall } from '../x402/paywall.js';
import { TestFacilitator } from '../x402/test-facilitator.js';
import { createDevnetSvmFacilitator, createGuardedHttpFacilitator } from '../x402/svm.js';
import { DEFAULT_CANON, devnetRequirements, loadDevnetKeypair, testRequirements } from './config.js';
import { createCanonServer } from './index.js';
import { dirname } from 'node:path';

const env = process.env;
const canonFile = env.CANON_FILE ?? DEFAULT_CANON;
const cc = compileCanon(loadCanonFile(canonFile));
const inference = createInferenceFromEnv(env);
const mode = (env.PAYMENT_MODE ?? 'off') as 'off' | 'test' | 'devnet';
const port = Number(env.PORT ?? 8787);
const host = env.HOST ?? '127.0.0.1';
const log = (l: Record<string, unknown>) => process.stdout.write(JSON.stringify({ t: new Date().toISOString(), ...l }) + '\n');

let paywall: Paywall | null = null;
let testFacilitator: TestFacilitator | undefined;
const resource = { url: `http://${host}:${port}/v1/canon/check`, description: 'Deterministic canon continuity check', mimeType: 'application/json' };
if (mode === 'test') {
  testFacilitator = new TestFacilitator();
  paywall = new Paywall({ facilitator: testFacilitator, requirements: testRequirements(env.PRICE_ATOMIC), resource, onEvent: (e) => log({ evt: 'x402', ...e }) });
} else if (mode === 'devnet') {
  const rpcUrl = env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com';
  if (!env.PAY_TO) throw new Error('PAYMENT_MODE=devnet needs PAY_TO (a devnet address)');
  let facilitator;
  let feePayer: string;
  if (env.FACILITATOR_URL) {
    facilitator = await createGuardedHttpFacilitator(env.FACILITATOR_URL);
    const sup = await facilitator.getSupported();
    feePayer = String(sup.kinds.find((k) => k.scheme === 'exact')?.extra?.feePayer ?? '');
  } else {
    if (!env.DEVNET_FEE_PAYER_KEYFILE) throw new Error('PAYMENT_MODE=devnet needs FACILITATOR_URL or DEVNET_FEE_PAYER_KEYFILE');
    const local = await createDevnetSvmFacilitator({ feePayerSecretKey: loadDevnetKeypair(env.DEVNET_FEE_PAYER_KEYFILE), rpcUrl });
    facilitator = local;
    feePayer = local.feePayer;
  }
  paywall = new Paywall({ facilitator, requirements: devnetRequirements({ payTo: env.PAY_TO, feePayer, amount: env.PRICE_ATOMIC, asset: env.ASSET_MINT }), resource, onEvent: (e) => log({ evt: 'x402', ...e }) });
}

const server = createCanonServer({ cc, inference, paywall, paymentMode: paywall ? mode : 'off', fs: new ReadOnlyCanonFs(dirname(canonFile)), testFacilitator, log });
server.listen(port, host, () => log({ evt: 'listening', url: `http://${host}:${port}`, canon: cc.canon.id, canon_hash: cc.hash, inference: inference.mode, payments: paywall ? mode : 'off' }));
