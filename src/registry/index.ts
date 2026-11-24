import { assertDevnetRpc } from '../x402/networks.js';

/**
 * Read-only connector for the Metaplex MPL Agent Registry on Solana devnet.
 * Program ids per https://www.metaplex.com/docs/smart-contracts/mpl-agent
 * (same addresses on mainnet and devnet). This module never signs or sends
 * transactions; it only reads, and it refuses non-devnet RPCs by genesis hash.
 *
 * Note: no claim is made that MPL Agent Registry is "the" official Solana
 * agent registry — it is the one canon-kit integrates with.
 */
export const MPL_AGENT_IDENTITY_PROGRAM = '1DREGFgysWYxLnRnKQnwrxnJQeSMk2HmGaC6whw2B2p';
export const MPL_AGENT_TOOLS_PROGRAM = 'TLREGni9ZEyGC3vnPZtqUh95xQ8oPqJSvNjvB7FGK8S';
export const DEFAULT_DEVNET_RPC = 'https://api.devnet.solana.com';

async function rpc<T>(url: string, method: string, params: unknown[], fetchImpl: typeof fetch = fetch): Promise<T> {
  const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(20000) });
  const j = (await r.json()) as { result?: T; error?: { code: number; message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.code} ${j.error.message}`);
  return j.result as T;
}

export interface ProgramStatus {
  program: string;
  label: string;
  exists: boolean;
  executable: boolean;
  owner: string | null;
}

/** Checks both registry programs are deployed + executable on the target devnet RPC. */
export async function registryProgramStatus(rpcUrl = DEFAULT_DEVNET_RPC, fetchImpl: typeof fetch = fetch): Promise<{ cluster: string; slot: number; programs: ProgramStatus[] }> {
  const cluster = await assertDevnetRpc(rpcUrl, fetchImpl);
  const res = await rpc<{ context: { slot: number }; value: Array<{ executable: boolean; owner: string } | null> }>(rpcUrl, 'getMultipleAccounts', [[MPL_AGENT_IDENTITY_PROGRAM, MPL_AGENT_TOOLS_PROGRAM], { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }], fetchImpl);
  const labels = ['MPL Agent Identity', 'MPL Agent Tools'];
  const programs = [MPL_AGENT_IDENTITY_PROGRAM, MPL_AGENT_TOOLS_PROGRAM].map((program, i) => {
    const a = res.value[i];
    return { program, label: labels[i]!, exists: !!a, executable: !!a?.executable, owner: a?.owner ?? null };
  });
  return { cluster, slot: res.context.slot, programs };
}

export interface AgentIdentityLookup {
  asset: string;
  registered: boolean;
  version: 'v2' | 'v1' | null;
  identityPda: string;
  agentToken: string | null;
}

async function umiFor(rpcUrl: string) {
  const [{ createUmi }, reg] = await Promise.all([import('@metaplex-foundation/umi-bundle-defaults'), import('@metaplex-foundation/mpl-agent-registry')]);
  const umi = createUmi(rpcUrl).use(reg.mplAgentIdentity());
  return { umi, reg };
}

/** Is this Core asset registered as an agent? Derives the identity PDA (v2, then v1) and reads it. */
export async function lookupAgentIdentity(assetAddress: string, rpcUrl = DEFAULT_DEVNET_RPC): Promise<AgentIdentityLookup> {
  await assertDevnetRpc(rpcUrl);
  const { umi, reg } = await umiFor(rpcUrl);
  const { publicKey } = await import('@metaplex-foundation/umi');
  const asset = publicKey(assetAddress);
  const pda2 = reg.findAgentIdentityV2Pda(umi, { asset });
  const v2 = await reg.safeFetchAgentIdentityV2(umi, pda2);
  if (v2) {
    const tok = v2.agentToken as { __option: string; value?: string };
    return { asset: assetAddress, registered: true, version: 'v2', identityPda: String(pda2[0]), agentToken: tok?.__option === 'Some' ? String(tok.value) : null };
  }
  const pda1 = reg.findAgentIdentityV1Pda(umi, { asset });
  const v1 = await reg.safeFetchAgentIdentityV1(umi, pda1);
  if (v1) return { asset: assetAddress, registered: true, version: 'v1', identityPda: String(pda1[0]), agentToken: null };
  return { asset: assetAddress, registered: false, version: null, identityPda: String(pda2[0]), agentToken: null };
}

/** Samples registered identities on devnet (read-only getProgramAccounts with a size filter). */
export async function sampleAgentIdentities(limit = 5, rpcUrl = DEFAULT_DEVNET_RPC): Promise<Array<{ identity: string; asset: string; version: 'v1' | 'v2' }>> {
  await assertDevnetRpc(rpcUrl);
  const { umi, reg } = await umiFor(rpcUrl);
  const out: Array<{ identity: string; asset: string; version: 'v1' | 'v2' }> = [];
  for (const [version, size, deser] of [
    ['v2', reg.getAgentIdentityV2Size(), reg.deserializeAgentIdentityV2],
    ['v1', reg.getAgentIdentityV1Size(), reg.deserializeAgentIdentityV1],
  ] as const) {
    if (out.length >= limit) break;
    const keys = await rpc<Array<{ pubkey: string }>>(rpcUrl, 'getProgramAccounts', [MPL_AGENT_IDENTITY_PROGRAM, { encoding: 'base64', dataSlice: { offset: 0, length: 0 }, filters: [{ dataSize: size }] }]);
    const { publicKey } = await import('@metaplex-foundation/umi');
    const pick = keys.slice(0, limit - out.length).map((k) => publicKey(k.pubkey));
    if (!pick.length) continue;
    const accts = await umi.rpc.getAccounts(pick);
    for (const a of accts) {
      if (!a.exists) continue;
      const d = (deser as (x: typeof a) => { publicKey: unknown; asset: unknown })(a);
      out.push({ identity: String(d.publicKey), asset: String(d.asset), version });
    }
  }
  return out;
}

/** Agent metadata document for a future (OK-gated) registration. Pure; sends nothing. */
export function buildAgentMetadata(opts: { name: string; description: string; endpoint: string }) {
  const u = new URL(opts.endpoint);
  if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') throw new Error('agent endpoint must be https');
  return {
    type: 'agent',
    name: opts.name.slice(0, 64),
    description: opts.description.slice(0, 280),
    services: [
      { name: 'canon-check', endpoint: new URL('/v1/canon/check', u).toString() },
      { name: 'canon-summary', endpoint: new URL('/v1/canon', u).toString() },
    ],
    registrations: [],
    supportedTrust: [],
  };
}
