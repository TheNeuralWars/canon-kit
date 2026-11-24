/** Read-only MPL Agent Registry probe on Solana devnet. Writes evidence/registry-probe.json. No signing, no sending. */
import { writeFileSync, mkdirSync } from 'node:fs';
import { registryProgramStatus, sampleAgentIdentities, lookupAgentIdentity, DEFAULT_DEVNET_RPC } from '../src/registry/index.js';

const rpc = process.env.SOLANA_RPC_URL ?? DEFAULT_DEVNET_RPC;
const out: Record<string, unknown> = { at: new Date().toISOString(), rpc_host: new URL(rpc).host, mode: 'read-only' };
out.status = await registryProgramStatus(rpc);
try {
  const sample = await sampleAgentIdentities(3, rpc);
  out.sample_identities = sample;
  if (sample[0]) out.lookup_registered = await lookupAgentIdentity(sample[0].asset, rpc);
} catch (e) {
  out.sample_error = (e as Error).message.slice(0, 200);
}
// a random, certainly-unregistered address (the system program) to show the negative path
out.lookup_unregistered = await lookupAgentIdentity('11111111111111111111111111111111', rpc);
mkdirSync('evidence', { recursive: true });
writeFileSync('evidence/registry-probe.json', JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
