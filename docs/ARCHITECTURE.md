# Architecture

canon-kit is layered so that **safety and correctness never depend on the layer above**.

```
┌────────────────────────── server (node:http) ──────────────────────────┐
│ /health  /v1/canon  /v1/policy  /v1/canon/check  (/v1/test/fund: test) │
└───────────────┬────────────────────────────────────────────────────────┘
                │ request headers + fingerprint(sha256 path+prompt+extraCalls)
        ┌───────▼────────┐   FacilitatorClient (verify/settle/getSupported)
        │  x402 Paywall  │──────────────┬────────────────────┬───────────────────────┐
        └───────┬────────┘   TestFacilitator      DevnetSvmFacilitator     Guarded HTTP facilitator
                │ settled     (offline ledger)    (@x402/svm exact,        (/supported must list
                │             canonkit:test        in-process, devnet)      exact on devnet)
        ┌───────▼────────┐
        │     agent      │ plan (naive) → POLICY → ReadOnlyCanonFs
        └───────┬────────┘
        ┌───────▼────────┐        ┌──────────────┐
        │    checker     │◄───────│ compiled     │◄── schema: validate + canonical hash
        │ (pure, no I/O) │        │ canon        │
        └───────┬────────┘        └──────────────┘
        ┌───────▼────────┐
        │   inference    │ mock | ollama-local | nosana (paid guard)   → text only
        └────────────────┘
        registry (read-only): MPL Agent Registry program status, identity lookup
```

## Layers

| Layer | Responsibility | Invariants (tested) |
|---|---|---|
| `schema` | Parse and validate untrusted canon JSON; canonical JSON + sha256 | unknown rule types rejected; cross-refs resolved; alias collisions rejected; unsafe regex rejected; hash independent of key order, NFC-stable |
| `checker` | Interpret rules over a prompt | pure; same input ⇒ identical report; clause-scoped evidence; longest-match mentions; ≤ 5 hits/rule; 8000-char cap |
| `policy` | Decide whether a tool call may run | allowlist only; path jail (`..`, abs, `~`, `%xx`, `\`, NUL, control chars); realpath re-check |
| `agent` | Orchestrate plan → policy → read → check → critique | planner is deliberately naive; blast radius = 0 writes / network / exec / signatures |
| `inference` | Optional natural-language critique | never alters `report`; output sanitised + capped; Nosana sends nothing with guard closed |
| `x402` | Monetise `/v1/canon/check` | devnet + offline test ledger only (mainnet and testnet blocked); requirements pinned (anti-downgrade); settle **before** serve; idempotent replay; 409 on cross-request reuse; crash-resume without double charge |
| `registry` | Discover agent identities | read-only RPC methods only; genesis-checked devnet (testnet/mainnet refused) |

## Rule semantics (summary)

- **Clauses** split on `. ! ? ; \n`; every rule evaluates within a clause so findings never bleed across sentences.
- **Mentions** come from display names, aliases and keys; longest names win and spans never overlap ("the harbor pilot" ≠ "the harbor").
- **Pronoun carry-over:** when a clause names no character but uses a pronoun of the single character named in the previous clause, that character is the subject. Two characters in one clause ⇒ no carry (avoids false attribution).
- **Verdict:** `PASS` iff no violations; `blocking` iff any `high`.

## Extension points

- New rule type: add to `schema/types.ts`, validation in `schema/validate.ts`, implementation in `checker/engine.ts` `IMPL`, tests.
- New facilitator: implement `FacilitatorClient` from `@x402/core/server`.
- New critic: implement `InferenceAdapter`.
- Persistent idempotency: implement `IdempotencyStore` (Redis/SQL) for multi-instance deployments.

## Deliberately out of scope (v0)

Mainnet, real funds, on-chain registration, posting Nosana jobs, any product logic (editions, passes, canon registry program). Those belong to separate, gated work.
