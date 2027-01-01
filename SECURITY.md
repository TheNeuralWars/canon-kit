# Security Policy

## Supported Versions

| Version | Supported | Notes |
|---|---|---|
| `0.1.x` | Yes | Solana devnet and offline `canonkit:test` ledger only |
| `< 0.1.0` | No | Pre-release |

## Reporting a Vulnerability

**Please do NOT open a public GitHub issue or pull request for suspected security vulnerabilities.**

Report vulnerabilities privately by email to **nico@goalworld.fun** with `[canon-kit security]` in the subject line.

Please include:
- Affected version or commit SHA and module (`schema`, `checker`, `policy`, `x402`, `inference`, `registry`, or `server`)
- Minimal reproduction steps or proof-of-concept
- Expected vs. actual security boundary behavior

Never include real private keys, seed phrases, or mainnet credentials in any report. Maintainers acknowledge reports within 72 hours and coordinate disclosure once a fix and regression test are merged.

## Scope

**In scope (`v0.1.x`):**
- Bypass of `assertNonMainnet` or `assertDevnetRpc` network/genesis guards
- x402 paywall requirement-pinning downgrade, replay double-settlement, or idempotency bypass (`src/x402/`)
- Agent tool allowlist or `ReadOnlyCanonFs` path-jail / symlink `realpath` escape (`src/policy/`)
- ReDoS or validator bypass in canon schema parsing (`src/schema/`)
- LLM critic output altering the deterministic `report.verdict` or `report_hash`

**Out of scope (`v0.1.x`):**
- Solana mainnet deployments (hard-blocked by design in v0)
- Third-party remote facilitator or public RPC infrastructure availability/security
- OS-level isolation beyond the in-process `ReadOnlyCanonFs` path jail (see `docs/THREAT_MODEL.md`)
