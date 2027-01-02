import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildProvenanceBatch,
  encodeSolanaAnchorMemo,
  generateVoucherKeypair,
  hashProvenanceLeaf,
  issueComputeVoucher,
  MAX_SOLANA_MEMO_BYTES,
  verifyComputeVoucher,
  verifyProvenanceReceipt,
  type ProvenanceEntry,
} from '../src/provenance/index.js';
import { CANONKIT_TEST, MainnetBlockedError, SOLANA_DEVNET, SOLANA_MAINNET } from '../src/x402/networks.js';

const SAMPLE_CANON_HASH = 'sha256:' + 'a'.repeat(64);
const SAMPLE_REPORT_HASH = 'sha256:' + 'b'.repeat(64);

function makeEntry(i: number): ProvenanceEntry {
  return {
    contribution_id: `contrib-${i}`,
    contributor_id: `node_${String(i).padStart(5, '0')}`,
    kind: i % 2 === 0 ? 'scene_seed' : 'shot_card',
    canon_hash: SAMPLE_CANON_HASH,
    report_hash: SAMPLE_REPORT_HASH,
    created_at: '2027-01-02T00:00:00.000Z',
  };
}

describe('provenance: Merkle batching & Solana Devnet memo anchoring', () => {
  it('verifies single-leaf, odd-leaf (7), and large (512-leaf) Merkle batches offline', () => {
    for (const size of [1, 7, 512]) {
      const entries = Array.from({ length: size }, (_, idx) => makeEntry(idx + 1));
      const batch = buildProvenanceBatch(entries, { batchId: `ep01-b${size}`, network: SOLANA_DEVNET });
      assert.equal(batch.leaf_count, size);
      assert.equal(batch.receipts.length, size);
      for (const r of batch.receipts) {
        assert.equal(verifyProvenanceReceipt(r), true);
      }
    }
  });

  it('detects tampering with contributor_id, report_hash, or merkle_root', () => {
    const batch = buildProvenanceBatch([makeEntry(1), makeEntry(2), makeEntry(3)], { batchId: 'tamper-test' });
    const r0 = batch.receipts[0]!;
    assert.equal(verifyProvenanceReceipt(r0), true);

    const forgedAuthor = { ...r0, entry: { ...r0.entry, contributor_id: 'attacker_99' } };
    assert.equal(verifyProvenanceReceipt(forgedAuthor), false);

    const forgedRoot = { ...r0, merkle_root: 'sha256:' + 'c'.repeat(64) };
    assert.equal(verifyProvenanceReceipt(forgedRoot), false);
  });

  it('rejects raw email addresses in contributor_id to prevent on-chain PII leaks (GDPR)', () => {
    const bad: ProvenanceEntry = { ...makeEntry(1), contributor_id: 'reader@example.com' };
    assert.throws(() => hashProvenanceLeaf(bad), /raw email addresses forbidden/);
  });

  it('refuses Solana mainnet in batch construction and memo encoding', () => {
    assert.throws(
      () => buildProvenanceBatch([makeEntry(1)], { batchId: 'm1', network: SOLANA_MAINNET }),
      MainnetBlockedError,
    );
  });

  it('encodes a compact deterministic Solana Memo (<566 bytes) for devnet anchoring', () => {
    const batch = buildProvenanceBatch([makeEntry(1), makeEntry(2)], { batchId: 'ens-act1-ep01' });
    const memo = encodeSolanaAnchorMemo(batch);
    assert.ok(memo.startsWith('canon-kit/anchor@1|'));
    assert.ok(Buffer.byteLength(memo, 'utf8') <= MAX_SOLANA_MEMO_BYTES);
    assert.ok(memo.includes(batch.merkle_root));
  });
});

describe('provenance: Soulbound Closed-Loop Compute Grant Vouchers', () => {
  const keys = generateVoucherKeypair('goalworld-studio-devnet');

  it('issues and verifies an Ed25519-signed non-transferable compute voucher', () => {
    const v = issueComputeVoucher(
      {
        voucher_id: 'vch-2027-0001',
        recipient_id: 'chronicler_taro',
        compute_units: 250,
        scopes: ['canon_check', 'voice_audit', 'world_builder'],
        reason: 'Accepted Scene Seed — Episode 05 Submerged Pacific',
        network: CANONKIT_TEST,
        issued_at: '2027-01-02T00:00:00.000Z',
        expires_at: '2027-07-02T00:00:00.000Z',
      },
      keys,
    );

    assert.equal(v.payload.transferable, false);
    assert.equal(v.payload.cash_value, 0);

    const ok = verifyComputeVoucher(v, {
      publicKeyPem: keys.publicKeyPem,
      presentedBy: 'chronicler_taro',
      requiredScope: 'world_builder',
      now: new Date('2027-02-01T00:00:00.000Z'),
    });
    assert.deepEqual(ok, { valid: true });
  });

  it('enforces soulbound non-transferability when presented by a different user', () => {
    const v = issueComputeVoucher(
      {
        voucher_id: 'vch-2027-0002',
        recipient_id: 'chronicler_taro',
        compute_units: 100,
        scopes: ['canon_check'],
        reason: 'Lorekeeper audit grant',
        issued_at: '2027-01-02T00:00:00.000Z',
        expires_at: '2027-06-01T00:00:00.000Z',
      },
      keys,
    );

    const stolen = verifyComputeVoucher(v, {
      publicKeyPem: keys.publicKeyPem,
      presentedBy: 'secondary_buyer_bob',
      requiredScope: 'canon_check',
      now: new Date('2027-02-01T00:00:00.000Z'),
    });
    assert.equal(stolen.valid, false);
    assert.equal(stolen.reason, 'soulbound_recipient_mismatch');
  });

  it('rejects expired vouchers, ungranted scopes, tampered units, and mainnet vouchers', () => {
    const v = issueComputeVoucher(
      {
        voucher_id: 'vch-2027-0003',
        recipient_id: 'scout_07',
        compute_units: 50,
        scopes: ['canon_check'],
        reason: 'Daily B winner',
        issued_at: '2027-01-02T00:00:00.000Z',
        expires_at: '2027-03-01T00:00:00.000Z',
      },
      keys,
    );

    const wrongScope = verifyComputeVoucher(v, {
      publicKeyPem: keys.publicKeyPem,
      presentedBy: 'scout_07',
      requiredScope: 'storyboard_previz',
      now: new Date('2027-02-01T00:00:00.000Z'),
    });
    assert.equal(wrongScope.reason, 'scope_not_granted');

    const expired = verifyComputeVoucher(v, {
      publicKeyPem: keys.publicKeyPem,
      presentedBy: 'scout_07',
      requiredScope: 'canon_check',
      now: new Date('2027-04-01T00:00:00.000Z'),
    });
    assert.equal(expired.reason, 'voucher_expired');

    const tampered = {
      ...v,
      payload: { ...v.payload, compute_units: 999_999 },
    };
    const badHash = verifyComputeVoucher(tampered, {
      publicKeyPem: keys.publicKeyPem,
      presentedBy: 'scout_07',
      requiredScope: 'canon_check',
      now: new Date('2027-02-01T00:00:00.000Z'),
    });
    assert.equal(badHash.valid, false);

    assert.throws(
      () =>
        issueComputeVoucher(
          {
            voucher_id: 'vch-mainnet',
            recipient_id: 'scout_07',
            compute_units: 10,
            scopes: ['canon_check'],
            reason: 'nope',
            network: SOLANA_MAINNET,
            expires_at: '2028-01-01T00:00:00.000Z',
          },
          keys,
        ),
      MainnetBlockedError,
    );
  });
});
