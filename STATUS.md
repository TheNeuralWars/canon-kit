# STATUS — canon-kit v0.1.0

REVIEW: approved (October, private) — `REVIEW_OCTOBER_CANONKIT_20261124.md` sha256 `2afc0c9af51198badd3b90f57cf4dfb580c134a13efc32807597f641007650d4`, 24 Nov 2026 09:42 Europe/Rome, reviewed HEAD `db6a408` / CI `45357665509`.
> This approval covers the quality of the **private** kit only. It is **NOT OK A** (going public), and authorises no submissions, Nosana jobs or mainnet.
Gate: Hermes CEO (QUALITY_BAR) · Decisions: Nico only
Visibility: **PRIVATE** repo. Making it public = OK A (plan: week of 4 Jan 2027, after October review).
Built: 24 Nov 2026 (Europe/Rome) by Hermes on the Goalchain VPS, under Nico's OK of 24 Nov 09:11 Rome (non-date-bound work).

Plan: `PLAN_SOLANA_FUNDING.md` **v4** (sha256 `f69b87b8a3b546788f8fb7f0c5fc4382bdf60094f51e73ab7246a49f3b82f6d9`). Originally built against v2 §2 / §5 / §9.2; scope unchanged.

## Scope (open-source core only)

| Piece | State | Mocked vs real |
|---|---|---|
| Canon schema v1 + validator + canonical hash | done | real |
| Checker (extracted from CanonGuard, now data-driven) | done | real, deterministic |
| Agent policy (allowlist, path jail, realpath) | done | real |
| x402 v2 paywall + idempotency + mainnet block | done | real codecs (`@x402/core` 2.32.0) |
| Offline TestFacilitator (`canonkit:test`) | done | **test ledger, not a chain** |
| Devnet facilitator (official `@x402/svm` exact) | done | **real devnet: verify isValid=true + settle success=true, finalized** (24 Nov 2026) |
| Guarded remote facilitator (pay.sh / x402.org) | code + type-checked | not exercised live (no facilitator chosen; needs OK if it requires sign-up) |
| Inference adapter mock / ollama-local / nosana | done | mock default; Ollama + Nosana tested only against local stubs; **no Nosana job posted, no Nosana call made** |
| Nosana critic job definition | written (`nosana/job-canon-critic.json`) | not posted |
| MPL Agent Registry connector | done | **real read-only devnet**; no registration |
| Reference HTTP server + CLI | done | real |
| Fictional sample canon "The Lantern Accord" | done | fictional, CC0 — no Neural Wars lore |

NOT built (held for the Colosseum sprint, per plan §5): `canon_registry` Anchor program, editions, season pass, Living Canon UI.

## Evidence (`evidence/`)

- `test-run.txt` — `npm test`: **162 tests, 162 pass, 0 fail** (after P2-1; was 157 at review) (Node 22, VPS). Mutation checks: removing requirement pinning fails 2 tests; disabling pronoun carry-over fails 1.
- `smoke-test-mode.txt` — server smoke: `/health`, 402 + `PAYMENT-REQUIRED`, demo agent pays → 200 + settlement → replay (no 2nd charge) → 409 on reuse.
- `registry-probe.json` — live devnet, read-only: both MPL Agent Registry programs executable; 3 identities sampled; PDA lookup matches on-chain identity.
- `devnet-x402-e2e.json` — **`result: PASS`** (24 Nov 2026, ~10:10 Europe/Rome). Real Solana devnet (genesis-checked), official `@x402/svm` client + facilitator. Unpaid → 402; facilitator verify `isValid: true`; settle `success: true`; payer 10.000000 → 9.998000 ckUSD-dev, payTo 0 → 0.002000 (finalized); replay of the same payment → 200 from cache (no new tx); reuse for a different request → 409. Asset is a self-minted devnet test token (no value; no Circle USDC needed). Client spend controls allow only that mint, capped at the 2000-unit price. No MPL Agent Registry registration.
  - create test mint: https://explorer.solana.com/tx/NpBzMure9FpWau9kNaosiyFmBS1QyHf9KSTg76ty3MPdWQuADBFaiQWnd5KNGRpPLhTKsQFWr22HFxuzs9oL9h4?cluster=devnet
  - create ATAs + mint 10: https://explorer.solana.com/tx/2KREw8QyScC3wxtpCxQ4mN19XwGDp25qVVoNrFoP7GsUWeU16oqddrmFUnekowE87i7qq6WbwXWqs4bq4fybbfQJ?cluster=devnet
  - x402 settlement: https://explorer.solana.com/tx/59N4Q1y2Qfan9rGw6VQXpU6UJJKGhHRptF2MpmdZzV7CnxcrSF1kHBDb9fC9YwvHXsWz4YaUoZjrnKzJyWE3CQ84?cluster=devnet

## Blockers / open items

1. ~~Devnet SOL~~ — resolved: Nico funded the fee payer `Gd46GMQxSg9oTG3HXKJp82iJn72jArQgV58yg2ZBAEcG` with 5 devnet SOL (24 Nov, 10:05 Europe/Rome); e2e PASS. Remaining: ~4.996 devnet SOL.
2. **Ollama** is not installed on the VPS (and the root disk is full), so `ollama-local` was not run against a real model.
3. Facilitator choice (self-host vs pay.sh sandbox) for the grant demo — decide before Jan.

## Safety checklist

- [x] Repo created `--private`; nothing public.
- [x] Devnet only: network allowlist = Solana devnet + offline `canonkit:test`; mainnet **and testnet** refused (allowlist + RPC genesis check). Testnet removed after October P2-1; no technical reason to keep it.
- [x] Zero spend: no Nosana jobs, no paid RPC, no purchases.
- [x] Devnet keypairs outside the repo (`/data/work/.canon-kit-devnet-keys`, 0700/0600); never printed.
- [x] `scripts/secret-scan.sh` clean before push; also in CI.
- [x] Sample canon fictional; no Neural Wars canon, no EPUB, no teaser.
- [x] No revenue-share or investment language.

## Review follow-ups (October P2s)

- P2-1 done: Solana testnet removed from the allowlist; testnet requirements and testnet RPCs are refused (tests added; THREAT_MODEL T6, ARCHITECTURE, README updated).
- P2-2 done: plan reference updated to v4; October approval recorded above.
- P2-3 open (non-blocking): a short `examples/LICENSE` (CC0) notice before publishing — to do at OK A.
