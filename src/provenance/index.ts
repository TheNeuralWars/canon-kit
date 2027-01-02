import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { canonicalize, hashCanonical, sha256Hex } from '../schema/hash.js';
import { assertNonMainnet, CANONKIT_TEST, SOLANA_DEVNET } from '../x402/networks.js';

/**
 * Non-speculative on-chain provenance & soulbound compute voucher primitives (`canon-kit/provenance`).
 *
 * Designed for 100k–500k+ creator communities without fungible token issuance:
 * 1. Domain-separated SHA-256 Merkle batching (RFC 6962 `0x00` leaf / `0x01` node prefixes)
 *    anchors up to 10,000 verified authorship + continuity receipts in a single Solana Devnet
 *    Memo / State-Compression root with zero PII on-chain.
 * 2. Ed25519-signed Soulbound Compute Grant Vouchers (`transferable: false`, `cash_value: 0`)
 *    reward accepted contributors with closed-loop SaaS / x402 compute credits (canon checks,
 *    editorial voice audits, storyboard pre-viz, and personal world-builder slots).
 */

export const PROVENANCE_SCHEMA = 'canon-kit/provenance@1' as const;
export const VOUCHER_SCHEMA = 'canon-kit/compute-voucher@1' as const;
export const MAX_BATCH_LEAVES = 10_000;
export const MAX_SOLANA_MEMO_BYTES = 566;

export type ContributionKind =
  | 'epigraph'
  | 'interlude'
  | 'scene_seed'
  | 'shot_card'
  | 'world_bundle'
  | 'lore_audit';

export type ComputeScope =
  | 'canon_check'
  | 'voice_audit'
  | 'storyboard_previz'
  | 'world_builder';

const VALID_KINDS = new Set<ContributionKind>([
  'epigraph',
  'interlude',
  'scene_seed',
  'shot_card',
  'world_bundle',
  'lore_audit',
]);

const VALID_SCOPES = new Set<ComputeScope>([
  'canon_check',
  'voice_audit',
  'storyboard_previz',
  'world_builder',
]);

export interface ProvenanceEntry {
  contribution_id: string;
  /** Pseudonymous handle/DID hash — raw emails (`@`) are rejected to prevent PII leakage on-chain. */
  contributor_id: string;
  kind: ContributionKind;
  canon_hash: string;
  report_hash: string;
  created_at: string;
}

export interface MerkleProofStep {
  sibling: string;
  position: 'left' | 'right';
}

export interface ProvenanceReceipt {
  schema: typeof PROVENANCE_SCHEMA;
  batch_id: string;
  network: string;
  entry: ProvenanceEntry;
  leaf_hash: string;
  leaf_index: number;
  leaf_count: number;
  merkle_root: string;
  inclusion_proof: MerkleProofStep[];
}

export interface ProvenanceBatch {
  schema: typeof PROVENANCE_SCHEMA;
  batch_id: string;
  network: string;
  canon_hash: string;
  leaf_count: number;
  merkle_root: string;
  leaves: string[];
  receipts: ProvenanceReceipt[];
}

function assertSha256Tag(val: string, field: string): void {
  if (!/^sha256:[0-9a-f]{64}$/.test(val)) {
    throw new Error(`provenance: ${field} must be sha256:<64 lowercase hex chars>`);
  }
}

export function validateProvenanceEntry(entry: ProvenanceEntry): void {
  if (!entry.contribution_id || !/^[A-Za-z0-9._:-]{2,128}$/.test(entry.contribution_id)) {
    throw new Error('provenance: invalid contribution_id');
  }
  if (!entry.contributor_id || entry.contributor_id.length < 2 || entry.contributor_id.length > 128) {
    throw new Error('provenance: invalid contributor_id');
  }
  if (entry.contributor_id.includes('@')) {
    throw new Error('provenance: contributor_id must be pseudonymous (raw email addresses forbidden on-chain)');
  }
  if (!VALID_KINDS.has(entry.kind)) {
    throw new Error(`provenance: unsupported kind "${String(entry.kind)}"`);
  }
  assertSha256Tag(entry.canon_hash, 'canon_hash');
  assertSha256Tag(entry.report_hash, 'report_hash');
  if (!entry.created_at || Number.isNaN(Date.parse(entry.created_at))) {
    throw new Error('provenance: created_at must be a valid ISO-8601 timestamp');
  }
}

/** RFC 6962 domain-separated leaf hash: `SHA256(0x00 || UTF8(canonicalJson(entry)))`. */
export function hashProvenanceLeaf(entry: ProvenanceEntry): string {
  validateProvenanceEntry(entry);
  const payload = Buffer.from(canonicalize(entry), 'utf8');
  const buf = Buffer.concat([Buffer.from([0x00]), payload]);
  return 'sha256:' + sha256Hex(buf);
}

/** RFC 6962 domain-separated internal node hash: `SHA256(0x01 || leftBytes || rightBytes)`. */
export function hashMerklePair(left: string, right: string): string {
  assertSha256Tag(left, 'left');
  assertSha256Tag(right, 'right');
  const l = Buffer.from(left.slice(7), 'hex');
  const r = Buffer.from(right.slice(7), 'hex');
  return 'sha256:' + sha256Hex(Buffer.concat([Buffer.from([0x01]), l, r]));
}

export function buildProvenanceBatch(
  entries: ProvenanceEntry[],
  opts: { batchId: string; network?: string } = { batchId: 'batch-1' },
): ProvenanceBatch {
  const network = opts.network ?? SOLANA_DEVNET;
  assertNonMainnet(network);
  if (!opts.batchId || !/^[A-Za-z0-9._:-]{2,64}$/.test(opts.batchId)) {
    throw new Error('provenance: batchId must be 2..64 safe ASCII chars');
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('provenance: entries must be a non-empty array');
  }
  if (entries.length > MAX_BATCH_LEAVES) {
    throw new Error(`provenance: batch exceeds MAX_BATCH_LEAVES (${MAX_BATCH_LEAVES})`);
  }

  const firstCanon = entries[0]!.canon_hash;
  const leaves = entries.map((e) => {
    if (e.canon_hash !== firstCanon) {
      throw new Error('provenance: all entries in one batch must share the same canon_hash');
    }
    return hashProvenanceLeaf(e);
  });

  // Build levels bottom-up; duplicate trailing odd node deterministically at each level
  const levels: string[][] = [leaves];
  let current = leaves;
  while (current.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < current.length; i += 2) {
      const left = current[i]!;
      const right = current[i + 1] ?? left;
      next.push(hashMerklePair(left, right));
    }
    levels.push(next);
    current = next;
  }

  const merkleRoot = current[0]!;
  const receipts: ProvenanceReceipt[] = entries.map((entry, idx) => {
    const proof: MerkleProofStep[] = [];
    let pos = idx;
    for (let lvl = 0; lvl < levels.length - 1; lvl++) {
      const row = levels[lvl]!;
      const isRight = pos % 2 === 1;
      const siblingIdx = isRight ? pos - 1 : pos + 1;
      const sibling = row[siblingIdx] ?? row[pos]!;
      proof.push({
        sibling,
        position: isRight ? 'left' : 'right',
      });
      pos = Math.floor(pos / 2);
    }
    return {
      schema: PROVENANCE_SCHEMA,
      batch_id: opts.batchId,
      network,
      entry,
      leaf_hash: leaves[idx]!,
      leaf_index: idx,
      leaf_count: entries.length,
      merkle_root: merkleRoot,
      inclusion_proof: proof,
    };
  });

  return {
    schema: PROVENANCE_SCHEMA,
    batch_id: opts.batchId,
    network,
    canon_hash: firstCanon,
    leaf_count: entries.length,
    merkle_root: merkleRoot,
    leaves,
    receipts,
  };
}

export function verifyProvenanceReceipt(receipt: ProvenanceReceipt): boolean {
  try {
    if (receipt.schema !== PROVENANCE_SCHEMA) return false;
    assertNonMainnet(receipt.network);
    const computedLeaf = hashProvenanceLeaf(receipt.entry);
    if (computedLeaf !== receipt.leaf_hash) return false;
    let acc = computedLeaf;
    for (const step of receipt.inclusion_proof) {
      acc = step.position === 'left'
        ? hashMerklePair(step.sibling, acc)
        : hashMerklePair(acc, step.sibling);
    }
    return acc === receipt.merkle_root;
  } catch {
    return false;
  }
}

/** Compact deterministic Solana Memo payload (<566 bytes) anchoring an entire batch root. */
export function encodeSolanaAnchorMemo(batch: Pick<ProvenanceBatch, 'batch_id' | 'network' | 'canon_hash' | 'leaf_count' | 'merkle_root'>): string {
  assertNonMainnet(batch.network);
  assertSha256Tag(batch.canon_hash, 'canon_hash');
  assertSha256Tag(batch.merkle_root, 'merkle_root');
  if (!Number.isInteger(batch.leaf_count) || batch.leaf_count < 1 || batch.leaf_count > MAX_BATCH_LEAVES) {
    throw new Error('provenance: invalid leaf_count for Solana memo');
  }
  const memo = `canon-kit/anchor@1|${batch.network}|${batch.batch_id}|${batch.canon_hash}|${batch.leaf_count}|${batch.merkle_root}`;
  if (Buffer.byteLength(memo, 'utf8') > MAX_SOLANA_MEMO_BYTES) {
    throw new Error(`provenance: anchor memo exceeds ${MAX_SOLANA_MEMO_BYTES} bytes`);
  }
  return memo;
}

// ---- Soulbound Closed-Loop Compute Grant Vouchers (Non-Transferable, MiCA-safe) ----

export interface VoucherKeypair {
  issuer_id: string;
  publicKeyPem: string;
  privateKeyPem: string;
}

export interface ComputeGrantVoucherPayload {
  schema: typeof VOUCHER_SCHEMA;
  voucher_id: string;
  issuer_id: string;
  /** Bound recipient handle/DID — cannot be redeemed by any other account. */
  recipient_id: string;
  network: string;
  compute_units: number;
  scopes: ComputeScope[];
  reason: string;
  transferable: false;
  cash_value: 0;
  issued_at: string;
  expires_at: string;
}

export interface SignedComputeGrantVoucher {
  payload: ComputeGrantVoucherPayload;
  payload_hash: string;
  signature_hex: string;
}

export function generateVoucherKeypair(issuerId = 'canon-kit-studio'): VoucherKeypair {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    issuer_id: issuerId,
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

export function issueComputeVoucher(
  input: {
    voucher_id: string;
    recipient_id: string;
    compute_units: number;
    scopes: ComputeScope[];
    reason: string;
    network?: string;
    issued_at?: string;
    expires_at: string;
  },
  keys: VoucherKeypair,
): SignedComputeGrantVoucher {
  const network = input.network ?? CANONKIT_TEST;
  assertNonMainnet(network);
  if (!input.voucher_id || !/^[A-Za-z0-9._:-]{3,96}$/.test(input.voucher_id)) {
    throw new Error('voucher: invalid voucher_id');
  }
  if (!input.recipient_id || input.recipient_id.includes('@') || input.recipient_id.length < 2) {
    throw new Error('voucher: recipient_id must be a non-empty pseudonymous id (no raw email)');
  }
  if (!Number.isInteger(input.compute_units) || input.compute_units < 1 || input.compute_units > 1_000_000) {
    throw new Error('voucher: compute_units must be an integer between 1 and 1,000,000');
  }
  if (!Array.isArray(input.scopes) || input.scopes.length === 0 || input.scopes.some((s) => !VALID_SCOPES.has(s))) {
    throw new Error('voucher: scopes must be a non-empty array of valid ComputeScope values');
  }
  const issuedAt = input.issued_at ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(issuedAt)) || Number.isNaN(Date.parse(input.expires_at))) {
    throw new Error('voucher: invalid issued_at or expires_at timestamp');
  }
  if (Date.parse(input.expires_at) <= Date.parse(issuedAt)) {
    throw new Error('voucher: expires_at must be after issued_at');
  }

  const payload: ComputeGrantVoucherPayload = {
    schema: VOUCHER_SCHEMA,
    voucher_id: input.voucher_id,
    issuer_id: keys.issuer_id,
    recipient_id: input.recipient_id,
    network,
    compute_units: input.compute_units,
    scopes: [...new Set(input.scopes)],
    reason: input.reason.slice(0, 240),
    transferable: false,
    cash_value: 0,
    issued_at: issuedAt,
    expires_at: input.expires_at,
  };

  const canonicalBytes = Buffer.from(canonicalize(payload), 'utf8');
  const payloadHash = hashCanonical(payload);
  const priv = createPrivateKey(keys.privateKeyPem);
  const sig = sign(null, canonicalBytes, priv);
  return {
    payload,
    payload_hash: payloadHash,
    signature_hex: sig.toString('hex'),
  };
}

export interface VoucherVerificationResult {
  valid: boolean;
  reason?: string;
}

export function verifyComputeVoucher(
  voucher: SignedComputeGrantVoucher,
  opts: {
    publicKeyPem: string;
    presentedBy: string;
    requiredScope: ComputeScope;
    now?: Date;
  },
): VoucherVerificationResult {
  try {
    const p = voucher.payload;
    if (!p || p.schema !== VOUCHER_SCHEMA) return { valid: false, reason: 'invalid_schema' };
    if (p.transferable !== false || p.cash_value !== 0) return { valid: false, reason: 'non_closed_loop_rejected' };
    assertNonMainnet(p.network);

    if (p.recipient_id !== opts.presentedBy) {
      return { valid: false, reason: 'soulbound_recipient_mismatch' };
    }
    if (!p.scopes.includes(opts.requiredScope)) {
      return { valid: false, reason: 'scope_not_granted' };
    }
    const nowMs = (opts.now ?? new Date()).getTime();
    if (nowMs >= Date.parse(p.expires_at)) {
      return { valid: false, reason: 'voucher_expired' };
    }
    if (hashCanonical(p) !== voucher.payload_hash) {
      return { valid: false, reason: 'payload_hash_mismatch' };
    }
    const pub = createPublicKey(opts.publicKeyPem);
    const sigOk = verify(
      null,
      Buffer.from(canonicalize(p), 'utf8'),
      pub,
      Buffer.from(voucher.signature_hex, 'hex'),
    );
    return sigOk ? { valid: true } : { valid: false, reason: 'invalid_signature' };
  } catch (e) {
    return { valid: false, reason: (e as Error).message };
  }
}
