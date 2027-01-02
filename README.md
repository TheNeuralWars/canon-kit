# canon-kit

**Keep a story world consistent — for humans, AI agents, and the agents that pay to ask.**

canon-kit is an open-source (MIT) toolkit for *living canons*: a JSON canon bundle, a deterministic continuity checker, a read-only agent tool policy, an **x402 v2** pay-per-query gate (Solana devnet and offline test ledger only in v0), pluggable advisory inference (`mock` · local `Ollama` · `Nosana`), and a read-only **MPL Agent Registry** connector.

> **Status:** `v0.2.0` · open-source core (see [STATUS.md](STATUS.md)). Devnet and offline test ledger only — mainnet and testnet are hard-blocked in code. The bundled canon is a **fictional sample** ("The Lantern Accord", CC0), not any real IP.

## 30-second tour

```text
            scene prompt ──►  POST /v1/canon/check
                                   │
             no PAYMENT-SIGNATURE? ├──► 402 + PAYMENT-REQUIRED (x402 v2, exact, devnet/test)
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
| **Not the LLM's call** | The critic gets text and returns text. A hostile critic saying "PASS" cannot flip a `REVISE` verdict (pinned by test). |
| **Anchorable** | `canon.hash` and `report_hash` are canonical-JSON SHA-256 digests, ready to be anchored on-chain in downstream apps. |

## Install & Use (npm package)

```bash
npm i canon-kit
npx canon-kit validate
npx canon-kit check "Ivo raises the Tidelamp in his right hand. A pistol gleams."
```

```ts
import { loadCanonFile } from 'canon-kit/schema';
import { compileCanon, checkPrompt } from 'canon-kit/checker';

const canon = compileCanon(loadCanonFile('my-canon.json'));
const report = checkPrompt('Ivo raises the Tidelamp in his right hand.', canon);
console.log(report.verdict, report.report_hash);
```

## Quickstart from source (`git clone`)

```bash
git clone https://github.com/TheNeuralWars/canon-kit.git
cd canon-kit
npm ci
npm test                       # 172 tests, offline, no keys, no network
npm run demo                   # 1-command x402 e2e demo: 402 → paid 200 REVISE → 200 replay → 409 reuse
npm run cli -- check "Ivo raises the Tidelamp in his right hand. A pistol gleams."
```

```jsonc
{
  "verdict": "REVISE", "blocking": true,
  "violations": [
    { "rule": "tidelamp_left_hand", "type": "side_lock", "severity": "high",
      "fix": "move the Tidelamp to his LEFT hand",
      "evidence_span": { "start": 0, "end": 41, "text": "Ivo raises the Tidelamp in his right hand" } },
    { "rule": "no_firearms", "type": "forbidden_term", "severity": "high",
      "fix": "replace firearms with harpoons, crossbows or signal flares",
      "evidence_span": { "start": 45, "end": 51, "text": "pistol" } }
  ],
  "canon": { "id": "lantern-accord-sample", "version": "1.0.0", "hash": "sha256:c9f7d792…" },
  "report_hash": "sha256:5a558306…"
}
```

### One-command x402 demo (`npm run demo`, from a source clone)

From a repository clone, `npm run demo` starts an ephemeral local server in `PAYMENT_MODE=test` (offline ed25519 voucher ledger, zero cost, no keys or RPC needed), checks `"Ivo raises the Tidelamp in his right hand. A pistol gleams."`, walks through all four x402 states, and shuts the server down cleanly:

1. Unpaid `POST /v1/canon/check` → `402 Payment Required` + `PAYMENT-REQUIRED` header
2. Paid `POST /v1/canon/check` with valid `PAYMENT-SIGNATURE` → `200 OK` + `REVISE` verdict, `violations`, and `report_hash`
3. Replay of the exact same payment + prompt → `200 OK` from idempotency cache (`x-canon-kit-replay: 1`, no second charge)
4. Reuse of the same payment on a different prompt → `409 Conflict` (`payment_already_used`)

### Manual server walkthrough (from a source clone, offline test ledger)

```bash
PAYMENT_MODE=test npm run serve &                       # http://127.0.0.1:8787
curl -i -X POST localhost:8787/v1/canon/check -H 'content-type: application/json' \
     -d '{"prompt":"Warden Oskel walks the Drowned Market."}'   # → 402 + PAYMENT-REQUIRED
npx tsx scripts/demo-agent-test.ts                       # agent: 402 → pay → 200 → replay → 409
kill %1
```

### Solana Devnet (real chain, zero real-world cost)

```bash
npm run devnet:probe   # read-only: MPL Agent Registry programs + sample identities on devnet
npm run devnet:e2e     # faucet SOL → self-minted test token → official @x402/svm settle on devnet
```

`devnet:e2e` uses throwaway devnet keypairs stored outside the repository (`CANON_KIT_KEY_DIR`, default `~/.canon-kit/devnet-keys`, `0700`/`0600`) and needs a fee-payer funded with **devnet** SOL (`https://faucet.solana.com`). It mints a valueless devnet test token (`ckUSD-dev`), settles a real x402 v2 payment through the official `@x402/svm` client + facilitator, and verifies cached replay (`200`) and cross-request reuse rejection (`409`). Without devnet SOL it falls back to an unfunded interop probe (`verify` only).

Verified on Solana devnet: **PASS** — on-chain settlement tx [`59N4Q1y2Qfan9rGw6VQXpU6UJJKGhHRptF2MpmdZzV7CnxcrSF1kHBDb9fC9YwvHXsWz4YaUoZjrnKzJyWE3CQ84`](https://explorer.solana.com/tx/59N4Q1y2Qfan9rGw6VQXpU6UJJKGhHRptF2MpmdZzV7CnxcrSF1kHBDb9fC9YwvHXsWz4YaUoZjrnKzJyWE3CQ84?cluster=devnet) (full trace in [`evidence/devnet-x402-e2e.json`](https://github.com/TheNeuralWars/canon-kit/blob/main/evidence/devnet-x402-e2e.json)).

## Modules

| Import | What | Mocked vs real |
|---|---|---|
| `canon-kit/schema` | Canon schema v1, validator with cross-reference + ReDoS screening, canonical hash | real |
| `canon-kit/checker` | Rule engine: `side_lock`, `attribute_lock`, `exclusive_trait`, `forbidden_term`, `location_lock`, `status_lock`, unknown `@`/`#` tags; clause scoping, longest-match mentions, single-antecedent pronoun carry-over | real |
| `canon-kit/policy` | Tool allowlist (`list_canon`, `read_canon`), string path jail + realpath re-check (symlinks) | real |
| `canon-kit/inference` | `mock` (deterministic) · `ollama-local` (loopback only) · `nosana` (paid-guarded; Ollama or OpenAI protocol) + Nosana job definition builder/validator | mock default; Ollama/Nosana tested against local stubs |
| `canon-kit/x402` | x402 **v2** paywall (official `@x402/core` codecs), anti-downgrade pinning, idempotency/replay, crash-resume, mainnet hard-block + RPC genesis check, devnet facilitator (official `@x402/svm`), guarded remote facilitator, offline `TestFacilitator` | test ledger in CI; **devnet verify + settle PASS** ([tx `59N4Q1y2…`](https://explorer.solana.com/tx/59N4Q1y2Qfan9rGw6VQXpU6UJJKGhHRptF2MpmdZzV7CnxcrSF1kHBDb9fC9YwvHXsWz4YaUoZjrnKzJyWE3CQ84?cluster=devnet)) |
| `canon-kit/registry` | MPL Agent Registry: program status, identity PDA lookup (v2→v1), sample identities, agent metadata builder | real read-only devnet; **no registration** |
| `canon-kit/provenance` | RFC-6962 SHA-256 Merkle batch provenance (up to 10k authorship/continuity receipts per Solana Devnet memo anchor, zero PII) + Ed25519 soulbound closed-loop compute vouchers (`transferable: false`, `cash_value: 0`) | real |
| `canon-kit/scaffold` | Personal World-Builder compiler (`canon-kit scaffold <brief.json>`): compiles any creator brief into a validated `canon@1` bundle, `canon_hash`, Nosana critic job, and MPL agent card | real |
| `canon-kit/server` | `node:http` reference server (`/health`, `/v1/canon`, `/v1/policy`, `/v1/canon/check`) | real |

## What is NOT in v0

- **No mainnet & no real USDC:** Solana mainnet and testnet are hard-blocked by both CAIP-2 network allowlists and live RPC `getGenesisHash` checks. Devnet e2e uses faucet SOL and a valueless self-minted devnet test token (`ckUSD-dev`).
- **No on-chain registry writes yet:** `canon-kit/registry` reads live MPL Agent Registry accounts and derives v2/v1 PDAs on Solana devnet, but does not send registration transactions or include an Anchor canon-registry program in v0.
- **No live Nosana job submission:** `canon-kit` builds and validates `nosana/job-canon-critic.json` and queries an already-running endpoint only when `CANON_KIT_ALLOW_PAID_INFERENCE=1`; it never posts jobs or spends tokens.
- **In-process path jail, not a Docker container:** `ReadOnlyCanonFs` enforces a strict two-tool allowlist, lexical path traversal checks, symlink `realpath` containment, and a 64 KB read limit inside the Node process; production multi-tenant hosts should run inside an OS/container sandbox.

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

`npx canon-kit validate my-canon.json` (or `npm run cli -- validate my-canon.json` from source) reports every issue with a JSON path. Full reference: [docs/CANON_SCHEMA.md](docs/CANON_SCHEMA.md).

## Docs

- [STATUS.md](STATUS.md) — verified v0.1.0 capabilities, devnet evidence links, non-goals, and public roadmap
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — layers, data flow, extension points
- [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) — x402 + agent threat model and the tests that pin each mitigation
- [docs/CANON_SCHEMA.md](docs/CANON_SCHEMA.md) — schema v1 and rule semantics
- [nosana/job-canon-critic.json](nosana/job-canon-critic.json) — critic job definition (**never posted by canon-kit**)
- [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) · [CHANGELOG.md](CHANGELOG.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)

## Safety defaults

- **Devnet only.** `assertNonMainnet` allows only Solana devnet and the offline `canonkit:test` ledger (mainnet and testnet refused); every RPC is checked by genesis hash before use.
- **No spend.** Nosana adapter is inert unless `CANON_KIT_ALLOW_PAID_INFERENCE=1`; no job posting code exists.
- **No keys in the repo.** Keypairs are refused if stored inside the repo or with loose permissions; `scripts/secret-scan.sh` runs in CI.
- **No secrets in logs.** Payment headers are never logged; only payment ids and tx signatures.

## Prior work

The checker, policy and mock-critic patterns are extracted and generalised from **CanonGuard** ([`TheNeuralWars/living-canon-vultr`](https://github.com/TheNeuralWars/living-canon-vultr), MIT, Nov 2026), where rules were hard-coded to one canon. `canon-kit` makes them data-driven and adds schema validation, canonical hashing, x402 v2 payments, inference adapters, and the MPL Agent Registry connector.

## Made with AI

**Made with AI (human-directed open-source software):** `canon-kit` is designed, directed, and maintained by Nico Pez (`@nicopez` / TheNeuralWars) using AI coding and review assistants under strict human governance, deterministic unit/integration tests (162 tests), static TypeScript checks, and automated secret scanning. At runtime, `canon-kit` continuity verdicts (`PASS` / `REVISE`) are 100% deterministic pure code — optional LLM critics provide advisory prose only and can never alter a verdict.

## License

MIT — see [LICENSE](LICENSE). The fictional sample canon in `examples/` ("The Lantern Accord") is dedicated to the public domain under CC0 1.0 — see [examples/LICENSE](examples/LICENSE).
