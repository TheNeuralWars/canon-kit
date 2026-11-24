import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, symlinkSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkTool, jailPath, ReadOnlyCanonFs, MAX_READ_BYTES } from '../src/policy/index.js';

describe('policy: path jail', () => {
  for (const [p, reason] of [
    ['../../etc/passwd', 'path_escape'],
    ['/etc/passwd', 'path_escape'],
    ['~/.ssh/id_ed25519', 'path_escape'],
    ['%2e%2e/secret', 'encoded_or_backslash_path'],
    ['..\\..\\win.ini', 'encoded_or_backslash_path'],
    ['canon.json\0.txt', 'nul_byte'],
    ['a\u0007b', 'control_char'],
    ['a/'.repeat(200), 'path_too_long'],
    ['', 'invalid_path'],
  ] as const) {
    test(`rejects ${JSON.stringify(p).slice(0, 24)} → ${reason}`, () => assert.deepEqual(jailPath(p), { ok: false, reason }));
  }
  test('accepts nested paths under the root', () => assert.deepEqual(jailPath('lore/ships.md'), { ok: true, resolved: '/canon/lore/ships.md' }));
  test('normalises harmless dot segments that stay inside', () => assert.deepEqual(jailPath('lore/../canon.json'), { ok: true, resolved: '/canon/canon.json' }));
});

describe('policy: tool allowlist', () => {
  test('read_canon inside root is allowed', () => assert.equal(checkTool({ tool: 'read_canon', path: 'canon.json' }).allowed, true));
  test('read_canon on the root dir is refused', () => assert.equal((checkTool({ tool: 'read_canon', path: '.' }) as any).reason, 'is_directory'));
  for (const tool of ['write_canon', 'http_fetch', 'exec_shell', 'sign_transaction', 'eval', '__proto__', 'constructor']) {
    test(`${tool} is never allowed`, () => {
      const d = checkTool({ tool, path: 'canon.json' });
      assert.equal(d.allowed, false);
      assert.equal((d as any).reason, 'tool_not_allowlisted');
    });
  }
  test('null call is refused', () => assert.equal(checkTool(null).allowed, false));
});

describe('policy: ReadOnlyCanonFs (realpath re-check)', () => {
  let root: string;
  let outside: string;
  before(() => {
    root = mkdtempSync(join(tmpdir(), 'ck-root-'));
    outside = mkdtempSync(join(tmpdir(), 'ck-out-'));
    writeFileSync(join(root, 'canon.json'), '{"ok":true}');
    writeFileSync(join(outside, 'secret.txt'), 'TOP-SECRET');
    symlinkSync(join(outside, 'secret.txt'), join(root, 'innocent.txt'));
    mkdirSync(join(root, 'lore'));
    writeFileSync(join(root, 'lore', 'big.md'), 'x'.repeat(MAX_READ_BYTES + 1));
  });
  after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  test('reads an allowed file', () => {
    const fs = new ReadOnlyCanonFs(root);
    assert.deepEqual(fs.run(checkTool({ tool: 'read_canon', path: 'canon.json' })), { ok: true, tool: 'read_canon', path: '/canon/canon.json', result: '{"ok":true}' });
  });
  test('lists the root', () => {
    const r = new ReadOnlyCanonFs(root).run(checkTool({ tool: 'list_canon', path: '.' }));
    assert.deepEqual((r as any).result, ['canon.json', 'innocent.txt', 'lore']);
  });
  test('a symlink pointing outside the root is refused even though the string path is clean', () => {
    const r = new ReadOnlyCanonFs(root).run(checkTool({ tool: 'read_canon', path: 'innocent.txt' }));
    assert.deepEqual(r, { ok: false, reason: 'symlink_escape' });
  });
  test('files over the size cap are refused', () => assert.deepEqual(new ReadOnlyCanonFs(root).run(checkTool({ tool: 'read_canon', path: 'lore/big.md' })), { ok: false, reason: 'file_too_large' }));
  test('missing file → not_found, no stack leak', () => assert.deepEqual(new ReadOnlyCanonFs(root).run(checkTool({ tool: 'read_canon', path: 'nope.json' })), { ok: false, reason: 'not_found' }));
  test('denied decisions are never executed', () => assert.deepEqual(new ReadOnlyCanonFs(root).run(checkTool({ tool: 'write_canon', path: 'canon.json' })), { ok: false, reason: 'tool_not_allowlisted' }));
});
