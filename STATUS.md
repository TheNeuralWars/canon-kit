# STATUS — canon-kit v0.2.0

Current release: **`0.2.0`** (MIT open-source core; Solana devnet and offline test ledger only).

## Verified capabilities (`v0.2.0`)

| Component | Status | Verification / Mode |
|---|---|---|
| Canon schema v1 + validator + canonical SHA-256 | Done | Real — cross-reference checks, alias collision checks, regex ReDoS screening, NFC-normalised canonical JSON hash |
| Deterministic continuity checker | Done | Real, pure, deterministic — 6 rule types (`side_lock`, `attribute_lock`, `exclusive_trait`, `forbidden_term`, `location_lock`, `status_lock`) + unknown `@`/`#` tags, clause scoping, single-antecedent pronoun carry-over |
| Agent tool policy & filesystem jail | Done | Real — allowlist (`list_canon`, `read_canon`), string path jail, symlink `realpath` containment check, 64 KB read cap |
| x402 v2 paywall + idempotency + network guard | Done | Real codecs (`@x402/core` 2.32.0), anti-downgrade field pinning, replay cache, 409 cross-request reuse rejection, crash-resume without double settlement |
| Offline `TestFacilitator` (`canonkit:test`) | Done | Offline ed25519 voucher test ledger (no blockchain, zero cost; used in CI and `npm run demo`) |
| Solana devnet facilitator (`@x402/svm` exact) | Done | **Verified & settled live on Solana devnet** (`verify isValid: true`, `settle success: true`, finalized on-chain) |
| Guarded remote HTTP facilitator | Implemented | Code + unit tests (`/supported` verified against devnet exact scheme before forwarding); no third-party hosted facilitator pinned by default |
| Inference adapters (`mock` · `ollama-local` · `nosana`) | Done | `mock` deterministic default; `ollama-local` (loopback-guarded) and `nosana` (paid-guarded via `CANON_KIT_ALLOW_PAID_INFERENCE=1`) verified against local HTTP stubs |
| Nosana critic job definition | Written | Validated JSON job definition (`nosana/job-canon-critic.json`); never auto-submitted by `canon-kit` |
| MPL Agent Registry connector | Done | **Live read-only Solana devnet** — program status, v2/v1 identity PDA lookup, sample identities, metadata builder |
| Reference HTTP server, CLI & 1-command demo | Done | Real `node:http` server, `canon-kit` CLI, and `npm run demo` offline x402 e2e walkthrough |
| Merkle batch provenance & soulbound compute vouchers (`canon-kit/provenance`) | Done | Real — RFC-6962 SHA-256 Merkle trees (up to 10k receipts/anchor), `<566B` Solana Devnet Memo encoder, PII email rejection, Ed25519 non-transferable closed-loop compute grant vouchers |
| Personal World-Builder compiler (`canon-kit/scaffold`) | Done | Real — deterministic brief-to-`canon@1` compiler + Nosana critic job + MPL agent manifest (`canon-kit scaffold`) |
| Sample canon ("The Lantern Accord") | Done | Fictional world (`examples/lantern-accord/canon.json`), dedicated to the public domain under CC0 1.0 (`examples/LICENSE`) |

## Evidence (`evidence/`)

- [`evidence/test-run.txt`](evidence/test-run.txt) — `npm test`: **162 tests, 32 suites, 162 pass, 0 fail** (offline, no private keys, no network required).
- [`evidence/smoke-test-mode.txt`](evidence/smoke-test-mode.txt) — HTTP server smoke test in `PAYMENT_MODE=test`: `/health` → `402` + `PAYMENT-REQUIRED` → signed voucher → `200` + `PAYMENT-RESPONSE` → cached replay (`200`, no second charge) → cross-request reuse (`409`).
- [`evidence/registry-probe.json`](evidence/registry-probe.json) — live read-only Solana devnet probe confirming both MPL Agent Registry programs (`1DREGFgysWYxLnRnKQnwrxnJQeSMk2HmGaC6whw2B2p` and `TLREGni9ZEyGC3vnPZtqUh95xQ8oPqJSvNjvB7FGK8S`) are deployed and executable, with sample v2 identity PDA lookups.
- [`evidence/devnet-x402-e2e.json`](evidence/devnet-x402-e2e.json) — **`result: PASS`** on live Solana devnet (genesis-hash verified) using the official `@x402/svm` exact client and facilitator with a valueless self-minted devnet test token (`ckUSD-dev`, mint `8vi7kaNm3t5vAGbSBcB6jNKtJXnyrDpwBFMtpPt6BvU1`), client spend controls capped at `2000` atomic units, finalized balance delta (`10.000000` → `9.998000` payer, `0` → `0.002000` payee), cached replay (`200`), and cross-request reuse rejection (`409`):
  - Create devnet test mint: [Explorer (`NpBzMure…`)](https://explorer.solana.com/tx/NpBzMure9FpWau9kNaosiyFmBS1QyHf9KSTg76ty3MPdWQuADBFaiQWnd5KNGRpPLhTKsQFWr22HFxuzs9oL9h4?cluster=devnet)
  - Create ATAs + mint 10 `ckUSD-dev`: [Explorer (`2KREw8Qy…`)](https://explorer.solana.com/tx/2KREw8QyScC3wxtpCxQ4mN19XwGDp25qVVoNrFoP7GsUWeU16oqddrmFUnekowE87i7qq6WbwXWqs4bq4fybbfQJ?cluster=devnet)
  - x402 payment settlement: [Explorer (`59N4Q1y2…`)](https://explorer.solana.com/tx/59N4Q1y2Qfan9rGw6VQXpU6UJJKGhHRptF2MpmdZzV7CnxcrSF1kHBDb9fC9YwvHXsWz4YaUoZjrnKzJyWE3CQ84?cluster=devnet)

## What is NOT in v0

- **No Solana mainnet (or testnet) support:** `assertNonMainnet` and `assertDevnetRpc` hard-block everything except Solana devnet (`solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1`) and the offline `canonkit:test` ledger. No real USDC or real-value funds are used.
- **No on-chain registry writes:** the MPL Agent Registry module is strictly read-only in v0. No agent registration transactions or custom Anchor canon-registry programs are included yet.
- **No live Nosana job submission:** `canon-kit` generates and validates `nosana/job-canon-critic.json` and talks to user-supplied endpoints when `CANON_KIT_ALLOW_PAID_INFERENCE=1`, but contains no job-posting or wallet-spending code.
- **No Docker/OS container sandbox:** `ReadOnlyCanonFs` enforces an in-process tool allowlist, lexical path jail, symlink `realpath` containment check, and 64 KB file cap rather than OS/container isolation.
- **Single-process default idempotency store:** `MemoryIdempotencyStore` is in-memory; multi-instance deployments should supply a persistent `IdempotencyStore` implementation (Redis/SQL).

## Public Roadmap

- **Milestone 1 — Core Kit v1:** freeze Canon Schema v1 and canonical hash specification with cross-language test vectors, richer CLI authoring diagnostics, and a hardened read-only container deployment recipe (`Dockerfile`).
- **Milestone 2 — Payments & Middleware:** Express / Node middleware adapter (`@x402/express` compatibility), persistent `IdempotencyStore` implementation (SQLite/Redis), and public hosted devnet sandbox endpoint.
- **Milestone 3 — Discovery, GPU Critic & Adoption:** opt-in MPL Agent Registry write/registration helper on devnet, live Nosana GPU critic benchmarks against open-weight models (`gemma3`, `qwen2.5`), and starter templates for interactive fiction and game worlds.
