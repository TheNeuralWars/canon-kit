import type { FacilitatorClient } from '@x402/core/server';
import type { PaymentPayload, PaymentRequirements, SupportedResponse } from '@x402/core/types';
import { assertDevnetRpc, assertNonMainnet, SOLANA_DEVNET } from './networks.js';

/**
 * In-process x402 facilitator for Solana DEVNET using the official
 * `@x402/svm` exact scheme. The fee-payer key must be a throwaway devnet
 * keypair (faucet SOL only). The RPC's genesis hash is checked before use,
 * so a mainnet URL is refused even if mislabelled.
 */
export async function createDevnetSvmFacilitator(opts: { feePayerSecretKey: Uint8Array; rpcUrl: string; network?: string }): Promise<FacilitatorClient & { feePayer: string }> {
  const network = (opts.network ?? SOLANA_DEVNET) as PaymentRequirements['network'];
  assertNonMainnet(network);
  await assertDevnetRpc(opts.rpcUrl);
  const [{ x402Facilitator }, { registerExactSvmScheme }, svm, kit] = await Promise.all([
    import('@x402/core/facilitator'),
    import('@x402/svm/exact/facilitator'),
    import('@x402/svm'),
    import('@solana/kit'),
  ]);
  const signer = await kit.createKeyPairSignerFromBytes(opts.feePayerSecretKey);
  const fac = new x402Facilitator();
  registerExactSvmScheme(fac, { signer: svm.toFacilitatorSvmSigner(signer, { defaultRpcUrl: opts.rpcUrl }), networks: network });
  return {
    feePayer: signer.address,
    verify: (p: PaymentPayload, r: PaymentRequirements) => fac.verify(p, r),
    settle: (p: PaymentPayload, r: PaymentRequirements) => fac.settle(p, r),
    getSupported: async () => fac.getSupported() as unknown as SupportedResponse,
  };
}

/**
 * Wraps a remote facilitator (e.g. a pay.sh sandbox or x402.org facilitator) and
 * refuses to use it unless its `/supported` lists `exact` on an allowed network.
 */
export async function createGuardedHttpFacilitator(url: string, network: string = SOLANA_DEVNET): Promise<FacilitatorClient> {
  assertNonMainnet(network);
  const { HTTPFacilitatorClient } = await import('@x402/core/server');
  const client = new HTTPFacilitatorClient({ url });
  const sup = await client.getSupported();
  if (!sup.kinds.some((k) => k.x402Version === 2 && k.scheme === 'exact' && k.network === network)) {
    throw new Error(`facilitator ${new URL(url).host} does not support exact on ${network}`);
  }
  return client;
}
