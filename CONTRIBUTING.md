# Contributing to canon-kit

Thank you for your interest in contributing to `canon-kit`.

## Prerequisites & Local Setup

- **Node.js `>= 22`** (CI verifies Node 22 and Node 24)
- No private keys, RPC credentials, or external services are required to run the test suite or the offline x402 demo.

```bash
npm ci
npm run scan:secrets
npm run typecheck
npm run build
npm test
npm run demo
```

## Architectural Invariants

Every pull request must preserve the core invariants documented in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md):

1. **Deterministic verdicts only:** `src/checker/` must remain pure and deterministic. Never let an LLM or remote call decide or mutate `report.verdict` or `report_hash`.
2. **Non-mainnet & zero implicit spend:** v0 targets Solana devnet and the offline `canonkit:test` ledger only. Never weaken `assertNonMainnet`, `assertDevnetRpc`, `loadDevnetKeypair`, or `CANON_KIT_ALLOW_PAID_INFERENCE`.
3. **Read-only tool policy:** `ReadOnlyCanonFs` must preserve tool allowlisting (`list_canon`, `read_canon`), lexical path-jail checks, symlink `realpath` containment, and read size limits.
4. **No secrets in git:** never commit keypairs, `.env` files, or credentials. `npm run scan:secrets` runs in CI on every push and PR.
5. **Tests required:** add deterministic unit or integration tests in `test/` for every new rule type, bug fix, or security mitigation.

## AI-Assisted Contributions

AI-assisted contributions are welcome provided that:
- You disclose AI assistance transparently in the PR description (`Made with AI`).
- You have personally reviewed, understood, and verified every line of code and test output locally before opening the PR.

## License

By contributing code to `canon-kit`, you agree that your contributions will be licensed under the [MIT License](LICENSE) (and any additions to `examples/` under [CC0 1.0](examples/LICENSE)).
