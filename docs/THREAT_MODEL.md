# Threat model (v0, devnet + offline test ledger only)

Assets: the payee's revenue, the payer's funds, the integrity of verdicts, the canon files, the host.
Trust boundaries: HTTP client ↔ server; server ↔ facilitator/RPC; server ↔ model endpoint; canon author ↔ engine.

| # | Threat | Mitigation | Pinned by test |
|---|---|---|---|
| T1 | **Downgrade**: client pays less / to another address / other asset | `accepted.{scheme,network,asset,amount,payTo,maxTimeoutSeconds}` and `extra.feePayer` must equal ours byte-for-byte before verify | `x402.test.ts` downgrade, payTo swap |
| T2 | **Replay** of one payment for many answers | `paymentId = sha256(canonical(accepted,payload))`; same id + same request ⇒ cached response, no second settle; same id + other request ⇒ 409 | idempotency suite, server e2e |
| T3 | **Double spend / nonce reuse** | Facilitator side: on-chain tx can land once (devnet); test ledger tracks `payer:nonce` | nonce reuse test |
| T4 | **Race**: same payment sent concurrently | per-payment lock; loser gets 409 `payment_in_flight` | concurrency test |
| T5 | **Paid but not served** (handler crash after settle) | settled record written before serving; retry with same payment + request resumes without re-settling | crash-resume test |
| T6 | **Mainnet (or testnet) by accident** | requirement network allowlist = Solana devnet + `canonkit:test` only (mainnet and testnet refused by name and CAIP-2 id) + RPC `getGenesisHash` check: only the devnet genesis is accepted (mainnet, testnet and unknown genesis refused, so mislabelled URLs fail) | network guard suite (incl. testnet requirement + testnet RPC refusal), registry mainnet refusal |
| T7 | **Malformed / oversized headers** | 16 KB cap, single header, base64/JSON decode guarded, x402 v2 only | 402 challenge suite |
| T8 | **Facilitator outage** | 502 with lock released; no partial state | facilitator exception test |
| T9 | **Prompt injection → tool abuse** | allowlist (read-only tools), path jail, realpath re-check; planner intentionally naive so policy is exercised | agent + policy suites |
| T10 | **LLM overrides verdict** | verdict computed before critique; critic output is advisory text only, sanitised, capped | hostile critic test |
| T11 | **Model prompt injection** | scene fenced in `<scene>`; system prompt says to ignore instructions inside; deterministic verdict restated | messages test |
| T12 | **Unexpected spend on Nosana** | adapter sends nothing unless `CANON_KIT_ALLOW_PAID_INFERENCE=1`; no job-posting code | nosana guard test (fetch spy = 0 calls) |
| T13 | **ReDoS via canon regex** | regex opt-in, ≤ 200 chars, no nested quantifiers/backrefs/lookbehind, must compile; prompt ≤ 8000 chars | regex screening suite |
| T14 | **Secrets in repo / logs** | keypairs refused inside repo or with loose perms; secret scan in CI; payment headers never logged | `secret-scan.sh` (CI) |
| T15 | **Symlink planted in canon dir** | realpath containment check before every read | symlink escape test |

## Known limitations

- In-memory idempotency store: single instance only. Use a shared store behind a load balancer.
- Remote facilitators are trusted for verify/settle results once `/supported` matches.
- The checker is lexical, not semantic: paraphrases that avoid every listed phrase pass. The optional critic can flag them, but never blocks.
- Pronoun carry-over is single-antecedent only.
