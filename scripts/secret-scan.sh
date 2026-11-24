#!/usr/bin/env bash
# Pre-push secret scan for canon-kit. Fails (exit 1) on anything that looks like a credential.
# Scans tracked + staged files (or all files when not in a git repo). Prints file:line only, never the match.
set -euo pipefail
cd "$(dirname "$0")/.."
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  mapfile -t FILES < <(git ls-files --cached --others --exclude-standard)
else
  mapfile -t FILES < <(find . -type f -not -path './node_modules/*' -not -path './dist/*' -not -path './.git/*')
fi
PATTERNS=(
  '-----BEGIN [A-Z ]*PRIVATE KEY-----'
  'ghp_[A-Za-z0-9]{30,}'
  'github_pat_[A-Za-z0-9_]{30,}'
  'gh[ousr]_[A-Za-z0-9]{30,}'
  'sk-[A-Za-z0-9_-]{24,}'
  'xox[baprs]-[A-Za-z0-9-]{10,}'
  'AKIA[0-9A-Z]{16}'
  'AIza[0-9A-Za-z_-]{35}'
  '\[ *([0-9]{1,3} *, *){63}[0-9]{1,3} *\]'
  '(api[_-]?key|secret|password|private[_-]?key|token)["'"'"' ]*[:=] *["'"'"'][^"'"'"' ]{12,}'
)
fail=0
for f in "${FILES[@]}"; do
  [[ -f "$f" ]] || continue
  case "$f" in package-lock.json|*.png|*.jpg|*.mp4) continue;; esac
  case "$(basename "$f")" in .env|.env.*) [[ "$f" == *.env.example ]] || { echo "BLOCK: env file tracked: $f"; fail=1; };; esac
  case "$(basename "$f")" in *keypair*.json|id.json|devnet-fee-payer.json|devnet-payer.json|devnet-pay-to.json|devnet-mint.json) echo "BLOCK: keypair-like file tracked: $f"; fail=1;; esac
  for p in "${PATTERNS[@]}"; do
    if hits=$(grep -nEI -- "$p" "$f" 2>/dev/null | grep -v 'secret-scan:allow' | cut -d: -f1 | tr '\n' ',' ); [[ -n "$hits" ]]; then
      echo "BLOCK: $f line(s) ${hits%,} match a secret pattern"; fail=1
    fi
  done
  # 64-byte base58 strings: tx signatures are fine, Solana keypairs (or anything that is not 64 bytes) block.
  if toks=$(grep -oEI -- '(^|[^A-Za-z0-9])[1-9A-HJ-NP-Za-km-z]{86,88}([^A-Za-z0-9]|$)' "$f" 2>/dev/null | grep -oE '[1-9A-HJ-NP-Za-km-z]{86,88}'); [[ -n "$toks" ]]; then
    if ! printf '%s\n' "$toks" | node scripts/base58-keypair-check.mjs >/dev/null; then
      echo "BLOCK: $f contains a base58 Solana keypair or non-signature 86-88 char base58 string"; fail=1
    fi
  fi
done
if [[ $fail -ne 0 ]]; then echo "secret-scan: FAILED"; exit 1; fi
echo "secret-scan: clean (${#FILES[@]} files)"
