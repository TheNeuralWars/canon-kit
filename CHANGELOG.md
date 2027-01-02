# Changelog

All notable changes to `canon-kit` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.0] - 2027-01-02
### Added
- **Merkle Batch Provenance & Soulbound Compute Vouchers (`canon-kit/provenance`):** RFC-6962 domain-separated SHA-256 Merkle batching (`buildProvenanceBatch`, `verifyProvenanceReceipt`, `encodeSolanaAnchorMemo` `<566B` for up to 10,000 authorship/continuity receipts per Solana Devnet anchor with on-chain PII email rejection) plus Ed25519-signed non-transferable closed-loop compute grant vouchers (`issueComputeVoucher`, `verifyComputeVoucher` with `transferable: false`, `cash_value: 0`).
- **Personal World-Builder Compiler (`canon-kit/scaffold` + CLI `canon-kit scaffold <brief.json>`):** deterministically compiles a creator's structured character/location/rule brief into a schema-validated `canon-kit/canon@1` bundle, canonical `canon_hash`, Nosana GPU critic job definition, and MPL Agent Registry metadata card.

## [0.1.0] - 2027-01-01

### Added
- **Canon Schema v1 (`canon-kit/schema`):** JSON validator with entity cross-reference checks, alias collision detection, regex ReDoS screening, and NFC-normalised canonical SHA-256 hashing.
- **Deterministic Continuity Checker (`canon-kit/checker`):** pure rule engine supporting `side_lock`, `attribute_lock`, `exclusive_trait`, `forbidden_term`, `location_lock`, `status_lock`, and unknown `@`/`#` entity tags with clause scoping and single-antecedent pronoun carry-over.
- **Agent Tool Policy (`canon-kit/policy`):** read-only tool allowlist (`list_canon`, `read_canon`), lexical path jail, symlink `realpath` containment check, and 64 KB file size cap.
- **x402 v2 Paywall (`canon-kit/x402`):** official `@x402/core` codecs, anti-downgrade requirement pinning, idempotency replay cache, cross-request reuse `409` rejection, crash-resume recovery, offline `TestFacilitator` (`canonkit:test`), guarded remote HTTP facilitator, and official `@x402/svm` exact Solana devnet facilitator (verified and settled on Solana devnet).
- **Inference Adapters (`canon-kit/inference`):** deterministic `mock` default, loopback-guarded `ollama-local`, paid-guarded `nosana` adapter, and Nosana critic job definition builder (`nosana/job-canon-critic.json`).
- **MPL Agent Registry Connector (`canon-kit/registry`):** read-only Solana devnet program status check, v2/v1 identity PDA lookup, sample identity reader, and agent metadata builder.
- **Server, CLI & Source Demo:** `node:http` reference server (`canon-kit/server`), `canon-kit` CLI (`validate`, `hash`, `check`, `nosana-job`, `registry-status`), and `npm run demo` one-command offline x402 end-to-end walkthrough from a repository clone.
- **Fictional Sample Canon:** "The Lantern Accord" (`examples/lantern-accord/canon.json`) released under CC0 1.0 (`examples/LICENSE`).
- **Test Suite & Threat Model:** 162 offline tests across 32 suites pinning T1–T15 mitigations in `docs/THREAT_MODEL.md`.

### Security
- Hard-blocked Solana mainnet and testnet across paywall requirements and RPC genesis-hash checks (`assertNonMainnet`, `assertDevnetRpc`).
- Refused devnet keypair directories and files inside the repository or with group/world permissions (`loadDevnetKeypair` and `assertKeyDirOutsideRepo`, verified in `npm run demo`), backed by `scripts/secret-scan.sh` in CI.

### Notes
- Pre-release git history (commits `8b64542` through `03cdb47`, authored by the project's AI coding assistant during private development) is preserved unrewritten by maintainer decision (`Nico Pez <nico@goalworld.fun>`) for authentic engineering provenance. Those four pre-release commits contain older internal review notes and a superseded non-repo key-directory default string, and were audited in full on `2027-01-01` confirming zero secrets, private keys, or credentials across the entire commit log.
