/** CAIP-2 network ids and the mainnet hard-block. canon-kit v0 never touches mainnet. */
export const SOLANA_DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1' as const;
export const SOLANA_TESTNET = 'solana:4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z' as const;
export const SOLANA_MAINNET = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' as const;
/** Offline test network served by TestFacilitator. Not a chain. */
export const CANONKIT_TEST = 'canonkit:test' as const;

export const ALLOWED_NETWORKS = new Set<string>([SOLANA_DEVNET, SOLANA_TESTNET, CANONKIT_TEST]);

/** Full genesis hashes (the CAIP-2 reference is their first 32 chars). */
export const GENESIS = Object.freeze({
  devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  testnet: '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z',
  mainnet: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
});

export class MainnetBlockedError extends Error {
  readonly code = 'mainnet_blocked';
}

export function assertNonMainnet(network: string): void {
  if (network === SOLANA_MAINNET || /^solana:5eykt4/.test(network) || network === 'solana' || network === 'solana-mainnet') {
    throw new MainnetBlockedError(`network ${network} is Solana mainnet — canon-kit v0 is devnet/test only`);
  }
  if (!ALLOWED_NETWORKS.has(network)) throw new MainnetBlockedError(`network ${network} is not on the devnet/test allowlist`);
}

/**
 * Asks the RPC for its genesis hash and refuses anything that is not devnet
 * (or testnet). A mislabelled mainnet URL can therefore never be used.
 */
export async function assertDevnetRpc(rpcUrl: string, fetchImpl: typeof fetch = fetch): Promise<'devnet' | 'testnet'> {
  const r = await fetchImpl(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getGenesisHash' }),
    signal: AbortSignal.timeout(10000),
  });
  const j = (await r.json()) as { result?: string };
  const g = String(j.result ?? '');
  if (g.startsWith(GENESIS.mainnet)) throw new MainnetBlockedError(`RPC ${new URL(rpcUrl).host} is mainnet-beta — refused`);
  if (g === GENESIS.devnet) return 'devnet';
  if (g.startsWith(GENESIS.testnet)) return 'testnet';
  throw new MainnetBlockedError(`RPC ${new URL(rpcUrl).host} has unknown genesis ${g.slice(0, 8)}… — refused`);
}
