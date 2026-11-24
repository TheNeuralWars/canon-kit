// secret-scan helper: reads base58 tokens (one per line) on stdin and exits 1 if ANY of them is a
// Solana keypair (64 bytes whose last 32 = ed25519 pubkey of the first 32) or does not decode to 64 bytes.
// 64-byte tx signatures pass. Never prints the tokens.
import { createPrivateKey, createPublicKey } from 'node:crypto';
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const dec = (s) => {
  let n = 0n; for (const c of s) { const i = A.indexOf(c); if (i < 0) return null; n = n * 58n + BigInt(i); }
  const out = []; while (n > 0n) { out.unshift(Number(n & 255n)); n >>= 8n; }
  for (const c of s) { if (c === '1') out.unshift(0); else break; }
  return Buffer.from(out);
};
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
let bad = 0, ok = 0;
for (const t of (await new Response(process.stdin).text()).split('\n').filter(Boolean)) {
  const b = dec(t);
  if (!b || b.length !== 64) { bad++; continue; }
  const pub = createPublicKey(createPrivateKey({ key: Buffer.concat([PKCS8, b.subarray(0, 32)]), format: 'der', type: 'pkcs8' }))
    .export({ format: 'der', type: 'spki' }).subarray(-32);
  if (pub.equals(b.subarray(32))) bad++; else ok++;
}
process.stdout.write(`${bad}\n`);
process.exit(bad ? 1 : 0);
