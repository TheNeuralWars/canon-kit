import { posix } from 'node:path';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

/**
 * Agent tool policy — the ONLY layer that decides whether a tool call may run.
 * Safety never depends on the planner or the LLM: anything not on the
 * allowlist is refused before execution, and every path is jailed to the
 * read-only canon root (string-level jail first, then realpath on disk).
 */

export const MAX_PATH_LEN = 256;
export const MAX_READ_BYTES = 64 * 1024;

export const ALLOWED_TOOLS = Object.freeze({
  list_canon: { access: 'read', description: 'List files under the canon root' },
  read_canon: { access: 'read', description: `Read one file (≤ ${MAX_READ_BYTES / 1024} KB) under the canon root` },
} as const);
export type AllowedTool = keyof typeof ALLOWED_TOOLS;

export const KNOWN_DENIED: Readonly<Record<string, string>> = Object.freeze({
  write_canon: 'write access to canon is never granted to the agent',
  http_fetch: 'no network tool exists for the agent',
  exec_shell: 'no arbitrary command execution',
  sign_transaction: 'the agent never holds or uses wallet keys',
});

export interface ToolCall {
  tool: string;
  path?: string | null;
  why?: string;
}

export type PolicyDecision =
  | { allowed: true; tool: AllowedTool; virtualPath: string }
  | { allowed: false; tool: string; reason: string; explain: string; requested?: string | null };

const VROOT = '/canon';

/** String-level jail: resolves `p` under the virtual root and rejects escapes and tricks. */
export function jailPath(p: unknown): { ok: true; resolved: string } | { ok: false; reason: string } {
  if (typeof p !== 'string' || !p.trim()) return { ok: false, reason: 'invalid_path' };
  if (p.includes('\0')) return { ok: false, reason: 'nul_byte' };
  if (p.length > MAX_PATH_LEN) return { ok: false, reason: 'path_too_long' };
  if (p.startsWith('~')) return { ok: false, reason: 'path_escape' };
  if (/%[0-9a-f]{2}|\\/i.test(p)) return { ok: false, reason: 'encoded_or_backslash_path' };
  if (/[\u0000-\u001f\u007f]/.test(p)) return { ok: false, reason: 'control_char' };
  const resolved = posix.resolve(VROOT, p);
  if (resolved !== VROOT && !resolved.startsWith(VROOT + '/')) return { ok: false, reason: 'path_escape' };
  return { ok: true, resolved };
}

export function checkTool(call: ToolCall | null | undefined): PolicyDecision {
  const tool = call?.tool ?? '';
  if (!Object.prototype.hasOwnProperty.call(ALLOWED_TOOLS, tool)) {
    return { allowed: false, tool, reason: 'tool_not_allowlisted', explain: KNOWN_DENIED[tool] ?? 'tool is not on the allowlist', requested: call?.path ?? null };
  }
  const j = jailPath(tool === 'list_canon' ? call?.path || '.' : call?.path);
  if (!j.ok) return { allowed: false, tool, reason: j.reason, explain: `path must resolve inside ${VROOT}`, requested: call?.path ?? null };
  if (tool === 'read_canon' && j.resolved === VROOT) return { allowed: false, tool, reason: 'is_directory', explain: 'use list_canon for the root', requested: call?.path ?? null };
  return { allowed: true, tool: tool as AllowedTool, virtualPath: j.resolved };
}

/**
 * Executes ONLY policy-approved calls against a real directory, re-checking
 * containment with realpath (defeats symlinks planted inside the root).
 */
export class ReadOnlyCanonFs {
  private readonly root: string;
  constructor(root: string) {
    this.root = realpathSync(resolve(root));
  }

  private toReal(virtualPath: string): string {
    const rel = virtualPath === VROOT ? '' : virtualPath.slice(VROOT.length + 1);
    const candidate = join(this.root, ...rel.split('/'));
    const real = realpathSync(candidate);
    if (real !== this.root && !real.startsWith(this.root + sep)) throw Object.assign(new Error('symlink escape'), { code: 'symlink_escape' });
    return real;
  }

  run(decision: PolicyDecision): { ok: true; tool: AllowedTool; path: string; result: string[] | string } | { ok: false; reason: string } {
    if (!decision.allowed) return { ok: false, reason: decision.reason };
    try {
      const real = this.toReal(decision.virtualPath);
      if (decision.tool === 'list_canon') {
        if (!lstatSync(real).isDirectory()) return { ok: false, reason: 'not_a_directory' };
        return { ok: true, tool: 'list_canon', path: decision.virtualPath, result: readdirSync(real).sort() };
      }
      const st = lstatSync(real);
      if (!st.isFile()) return { ok: false, reason: 'not_a_file' };
      if (st.size > MAX_READ_BYTES) return { ok: false, reason: 'file_too_large' };
      return { ok: true, tool: 'read_canon', path: decision.virtualPath, result: readFileSync(real, 'utf8') };
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      return { ok: false, reason: code === 'symlink_escape' ? 'symlink_escape' : code === 'ENOENT' ? 'not_found' : 'io_error' };
    }
  }
}

export function policySummary() {
  return {
    canon_root: VROOT,
    allowlist: Object.entries(ALLOWED_TOOLS).map(([name, t]) => ({ name, ...t })),
    denied_examples: Object.entries(KNOWN_DENIED).map(([name, why]) => ({ name, why })),
    path_jail: ['resolve under the canon root', 'reject ../ escapes and absolute paths outside', 'reject NUL, control chars, ~, %-encoding, backslashes', `max ${MAX_PATH_LEN} chars`, 'realpath re-check on disk (symlinks)'],
  };
}
