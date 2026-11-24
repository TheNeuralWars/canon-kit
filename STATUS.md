# STATUS — canon-kit v0.1.0

REVIEW: pending (October)
Gate: Hermes CEO (QUALITY_BAR) · Decisions: Nico only
Visibility: **PRIVATE** repo. Making it public = OK A (plan: week of 4 Jan 2027, after October review).
Built: 24 Nov 2026 (Europe/Rome) by Hermes on the Goalchain VPS, under Nico's OK of 24 Nov 09:11 Rome (non-date-bound work).

## Scope (PLAN_SOLANA_FUNDING v2 §2 / §5 / §9.2 — open-source core only)

| Piece | State | Mocked vs real |
|---|---|---|
| Canon schema v1 + validator + canonical hash | done | real |
| Checker (extracted from CanonGuard, now data-driven) | done | real, deterministic |
| Agent policy (allowlist, path jail, realpath) | done | real |
| x402 v2 paywall + idempotency + mainnet block | done | real codecs (`@x402/core` 2.32.0) |
| Offline TestFacilitator (`canonkit:test`) | done | **test ledger, not a chain** |
| Devnet facilitator (official `@x402/svm` exact) | done | **verify proven live on devnet; settlement blocked (no faucet SOL)** |
| Guarded remote facilitator (pay.sh / x402.org) | code + type-checked | not exercised live (no facilitator chosen; needs OK if it requires sign-up) |
| Inference adapter mock / ollama-local / nosana | done | mock default; Ollama + Nosana tested only against local stubs; **no Nosana job posted, no Nosana call made** |
| Nosana critic job definition | written (`nosana/job-canon-critic.json`) | not posted |
| MPL Agent Registry connector | done | **real read-only devnet**; no registration |
| Reference HTTP server + CLI | done | real |
| Fictional sample canon "The Lantern Accord" | done | fictional, CC0 — no Neural Wars lore |

NOT built (held for the Colosseum sprint, per plan §5): `canon_registry` Anchor program, editions, season pass, Living Canon UI.

## Evidence (`evidence/`)

- `test-run.txt` — `npm test`: **157 tests, 157 pass, 0 fail** (Node 22, VPS). Mutation checks: removing requirement pinning fails 2 tests; disabling pronoun carry-over fails 1.
- `smoke-test-mode.txt` — server smoke: `/health`, 402 + `PAYMENT-REQUIRED`, demo agent pays → 200 + settlement → replay (no 2nd charge) → 409 on reuse.
- `registry-probe.json` — live devnet, read-only: both MPL Agent Registry programs executable; 3 identities sampled; PDA lookup matches on-chain identity.
- `devnet-x402-e2e.json` — `result: BLOCKED_NO_FAUCET_SOL`. Interop probe: official `@x402/svm` client built + signed a real devnet USDC payment, Paywall pinned it, official facilitator verified against devnet → rejected as unfunded (`invalid_exact_svm_recipient_ata_missing`). **No devnet tx signatures yet.**

## Blockers / open items

1. **Devnet SOL.** Public RPC faucet returns HTTP 410 ("faucet closed"). To finish the real settlement run, someone with a GitHub sign-in must request devnet SOL at https://faucet.solana.com for the throwaway fee payer `Gd46GMQxSg9oTG3HXKJp82iJn72jArQgV58yg2ZBAEcG` (devnet only, zero value). Then `npm run devnet:e2e`.
2. **Ollama** is not installed on the VPS (and the root disk is full), so `ollama-local` was not run against a real model.
3. Facilitator choice (self-host vs pay.sh sandbox) for the grant demo — decide before Jan.

## Safety checklist

- [x] Repo created `--private`; nothing public.
- [x] No mainnet code path (network allowlist + RPC genesis check).
- [x] Zero spend: no Nosana jobs, no paid RPC, no purchases.
- [x] Devnet keypairs outside the repo (`/data/work/.canon-kit-devnet-keys`, 0700/0600); never printed.
- [x] `scripts/secret-scan.sh` clean before push; also in CI.
- [x] Sample canon fictional; no Neural Wars canon, no EPUB, no teaser.
- [x] No revenue-share or investment language.
