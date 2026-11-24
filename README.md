# canon-kit

**Keep a story world consistent — for humans, AI agents, and the agents that pay to ask.**

canon-kit is an open-source (MIT) toolkit for *living canons*: a JSON canon bundle, a deterministic continuity checker, a read-only agent policy, an **x402 pay-per-query** middleware for Solana (devnet/test only in v0), pluggable inference (mock · local Ollama · Nosana) and a read-only **MPL Agent Registry** connector.

> **Status:** v0.1.0 · private preview · `REVIEW: approved` by October for the private kit (not a go-public OK; see [STATUS.md](STATUS.md)). Devnet only — mainnet and testnet are hard-blocked in code. The bundled canon is a **fictional sample** ("The Lantern Accord"), not any real IP.

## 30-second tour

```text
            scene prompt ──►  POST /v1/canon/check
                                   │
             no PAYMENT-SIGNATURE? ├──► 402 + PAYMENT-REQUIRED (x402 v2, exact, devnet)
                                   │
   PAYMENT-SIGNATURE ─► Paywall ── pin requirements ─ idempotency ─ facilitator.verify ─ settle
                                   │                                    (official @x402/svm on devnet,
                                   ▼                                     or offline TestFacilitator)
                         Agent:  plan ─► POLICY (allowlist + path jail) ─► read-only canon fs
                                   │
                                   ▼
                     Deterministic checker (pure, no LLM) ──► report + report_hash
                                   │
                                   ▼
                     Critic (mock | ollama-local | nosana*) ── text only, never changes the verdict
                                   │
                                   ▼
                     200 + PAYMENT-RESPONSE  (replay of the same payment = cached, never re-charged)
   * Nosana adapter refuses to send anything unless CANON_KIT_ALLOW_PAID_INFERENCE=1
```

| Verdict is… | Because… |
|---|---|
| **Deterministic** | Rules are data, interpreted by pure functions. Same prompt + canon ⇒ byte-identical report and `report_hash`. |
| **Not the LLM's call** | The critic gets text and returns text. A hostile critic saying "PASS" cannot flip a `REVISE` (tested). |
| **Anchorable** | `canon.hash` and `report_hash` are canonical-JSON sha256 digests, ready to be recorded on-chain later. |

## Quickstart

```bash
npm ci
npm test                       # 162 tests, offline, no keys, no network
npm run cli -- check "Ivo raises the Tidelamp in his right hand. A pistol gleams."
```

```jsonc
{
  "verdict": "REVISE", "blocking": true,
  "violations": [
    { "rule": "tidelamp_left_hand", "severity": "high", "evidence_span": { "text": "Ivo raises the Tidelamp in his right hand" }, "fix": "move the Tidelamp to his LEFT hand" },
    { "rule": "no_firearms", "severity": "high", "evidence_span": { "text": "pistol" } }
  ],
  "canon": { "id": "lantern-accord-sample", "hash": "sha256:c9f7…" }, "report_hash": "sha256:…"
}
```

### Paid API in 3 commands (offline test ledger, zero cost)

```bash
PAYMENT_MODE=test npm run serve &                       # http://127.0.0.1:8787
curl -i -X POST localhost:8787/v1/canon/check -H 'content-type: application/json' \
     -d '{"prompt":"Warden Oskel walks the Drowned Market."}'   # → 402 + PAYMENT-REQUIRED
npx tsx scripts/demo-agent-test.ts                       # agent: 402 → pay → 200 → replay (no 2nd charge)
```

### Devnet (real chain, still zero cost)

```bash
npm run devnet:probe   # read-only: MPL Agent Registry programs + sample identities on devnet
npm run devnet:e2e     # faucet SOL → self-minted test token → official @x402/svm settle on devnet
```

`devnet:e2e` needs a fee-payer funded with **devnet** SOL (the public RPC faucet is closed, HTTP 410; use https://faucet.solana.com). It mints a valueless devnet test token, pays a real x402 request through the official `@x402/svm` client + facilitator, and checks replay/reuse. Without SOL it falls back to an unfunded *interop probe* (verify only). Last run: **PASS**, settled on devnet — see [`evidence/devnet-x402-e2e.json`](evidence/devnet-x402-e2e.json).

## Modules

| Import | What | Mocked vs real |
|---|---|---|
| `canon-kit/schema` | Canon schema v1, validator with cross-reference + ReDoS screening, canonical hash | real |
| `canon-kit/checker` | Rule engine: `side_lock`, `attribute_lock`, `exclusive_trait`, `forbidden_term`, `location_lock`, `status_lock`, unknown `@`/`#` tags; clause scoping, longest-match mentions, single-antecedent pronoun carry-over | real |
| `canon-kit/policy` | Tool allowlist (`list_canon`, `read_canon`), string path jail + realpath re-check (symlinks) | real |
| `canon-kit/inference` | `mock` (deterministic) · `ollama-local` (loopback only) · `nosana` (paid-guarded; Ollama or OpenAI protocol) + Nosana job definition builder/validator | mock default; Ollama/Nosana tested against local stubs |
| `canon-kit/x402` | x402 **v2** paywall (official `@x402/core` codecs), anti-downgrade pinning, idempotency/replay, crash-resume, mainnet hard-block + RPC genesis check, devnet facilitator (official `@x402/svm`), guarded remote facilitator, offline `TestFacilitator` | test ledger in CI; devnet verify proven live; devnet settle pending faucet SOL |
| `canon-kit/registry` | MPL Agent Registry: program status, identity PDA lookup (v2→v1), sample identities, agent metadata builder | real read-only devnet; **no registration** |
| `canon-kit/server` | `node:http` reference server (`/health`, `/v1/canon`, `/v1/policy`, `/v1/canon/check`) | real |

## Write your own canon

```jsonc
{
  "schema": "canon-kit/canon@1", "id": "my-world", "title": "My World", "version": "1.0.0", "fictional": true,
  "entities": {
    "characters": { "nell_brask": { "display_name": "Nell Brask", "pronouns": ["she", "her"] } },
    "locations":  { "salt_flats": { "display_name": "Salt Flats" } }
  },
  "rules": [
    { "id": "nell_ring_right", "type": "side_lock", "subject": "iron ring", "bearer": "nell_brask",
      "side": "right", "body_parts": ["hand", "finger"], "severity": "medium", "message": "Iron ring on the right hand." }
  ]
}
```

`npm run cli -- validate my-canon.json` reports every issue with a JSON path. Full reference: [docs/CANON_SCHEMA.md](docs/CANON_SCHEMA.md).

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — layers, data flow, extension points
- [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) — x402 + agent threat model and the tests that pin each mitigation
- [docs/CANON_SCHEMA.md](docs/CANON_SCHEMA.md) — schema v1 and rule semantics
- [nosana/job-canon-critic.json](nosana/job-canon-critic.json) — critic job definition (**never posted by canon-kit**)

## Safety defaults

- **Devnet only.** `assertNonMainnet` allows only Solana devnet and the offline `canonkit:test` ledger (mainnet and testnet refused); every RPC is checked by genesis hash before use.
- **No spend.** Nosana adapter is inert unless `CANON_KIT_ALLOW_PAID_INFERENCE=1`; no job posting code exists.
- **No keys in the repo.** Keypairs are refused if stored inside the repo or with loose permissions; `scripts/secret-scan.sh` runs in CI.
- **No secrets in logs.** Payment headers are never logged; only payment ids and tx signatures.

## Prior work

The checker, policy and mock-critic patterns are extracted and generalised from **CanonGuard** (`TheNeuralWars/living-canon-vultr`, MIT, Nov 2026), where rules were hard-coded to one canon. canon-kit makes them data-driven and adds schema validation, hashing, x402, inference adapters and the registry connector.

## License

MIT — see [LICENSE](LICENSE). The sample canon in `examples/` is CC0.
