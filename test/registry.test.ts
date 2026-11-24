import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { registryProgramStatus, buildAgentMetadata, MPL_AGENT_IDENTITY_PROGRAM, MPL_AGENT_TOOLS_PROGRAM } from '../src/registry/index.js';
import { GENESIS } from '../src/x402/networks.js';

function stubRpc(genesis: string, accounts: Array<{ executable: boolean; owner: string } | null>) {
  const calls: string[] = [];
  const f = (async (_u: string, init: RequestInit) => {
    const { method } = JSON.parse(String(init.body));
    calls.push(method);
    const result = method === 'getGenesisHash' ? genesis : { context: { slot: 42 }, value: accounts };
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  }) as typeof fetch;
  return { f, calls };
}

describe('registry: read-only program status', () => {
  test('pins the MPL Agent Registry program ids', () => {
    assert.equal(MPL_AGENT_IDENTITY_PROGRAM, '1DREGFgysWYxLnRnKQnwrxnJQeSMk2HmGaC6whw2B2p');
    assert.equal(MPL_AGENT_TOOLS_PROGRAM, 'TLREGni9ZEyGC3vnPZtqUh95xQ8oPqJSvNjvB7FGK8S');
  });
  test('reports executable programs on devnet using only read methods', async () => {
    const up = { executable: true, owner: 'BPFLoaderUpgradeab1e11111111111111111111111' };
    const { f, calls } = stubRpc(GENESIS.devnet, [up, up]);
    const s = await registryProgramStatus('https://rpc.example', f);
    assert.equal(s.cluster, 'devnet');
    assert.ok(s.programs.every((p) => p.executable));
    assert.deepEqual(calls, ['getGenesisHash', 'getMultipleAccounts']);
  });
  test('missing program is reported, not thrown', async () => {
    const { f } = stubRpc(GENESIS.devnet, [null, null]);
    const s = await registryProgramStatus('https://rpc.example', f);
    assert.deepEqual(s.programs.map((p) => p.exists), [false, false]);
  });
  test('a mainnet RPC is refused before any account read', async () => {
    const { f, calls } = stubRpc(GENESIS.mainnet + 'xyz', []);
    await assert.rejects(registryProgramStatus('https://rpc.example', f), /mainnet/);
    assert.deepEqual(calls, ['getGenesisHash']);
  });
});

describe('registry: agent metadata (pure, nothing sent)', () => {
  test('builds services from an https endpoint', () => {
    const m = buildAgentMetadata({ name: 'canon-kit sample critic', description: 'Checks scenes against a fictional sample canon', endpoint: 'https://canon.example/' });
    assert.deepEqual(m.services.map((s) => s.endpoint), ['https://canon.example/v1/canon/check', 'https://canon.example/v1/canon']);
    assert.equal(m.type, 'agent');
  });
  test('refuses plain-http public endpoints', () => assert.throws(() => buildAgentMetadata({ name: 'x', description: 'y', endpoint: 'http://canon.example' }), /https/));
});

describe('registry: live devnet (opt-in: CANON_KIT_DEVNET=1)', { skip: process.env.CANON_KIT_DEVNET !== '1' }, () => {
  test('both programs are executable on public devnet', async () => {
    const s = await registryProgramStatus();
    assert.ok(s.programs.every((p) => p.executable));
  });
});
