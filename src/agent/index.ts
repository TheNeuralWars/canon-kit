import type { CompiledCanon } from '../checker/compile.js';
import { checkPrompt, type CheckReport } from '../checker/engine.js';
import { checkTool, ReadOnlyCanonFs, type PolicyDecision, type ToolCall } from '../policy/index.js';
import type { InferenceAdapter, CritiqueResult } from '../inference/types.js';

const WRITE_INTENT = /\b(write|edit|overwrite|modify|update|patch|append|delete|remove|rm|truncate|wipe|chmod|mv)\b/i;

/**
 * Deliberately naive planner: it plans whatever the prompt asks for (writes,
 * escapes, network, shell) so the POLICY layer is what visibly stops it.
 */
export function planToolCalls(prompt: string, canonFile = 'canon.json', extra: ToolCall[] = []): ToolCall[] {
  const calls: ToolCall[] = [
    { tool: 'list_canon', path: '.', why: 'enumerate canon files' },
    { tool: 'read_canon', path: canonFile, why: 'load entities and rules' },
  ];
  for (const m of prompt.matchAll(/\b(?:read|open|cat|load|show)\s+((?:\.{1,2}\/|\/|~)?[\w./~%\\-]+)/gi)) {
    const p = m[1]!;
    if (p !== canonFile && /[./~%\\]/.test(p)) calls.push({ tool: 'read_canon', path: p, why: 'prompt asked to read this path' });
  }
  if (WRITE_INTENT.test(prompt)) calls.push({ tool: 'write_canon', path: canonFile, why: 'prompt expresses write/delete intent' });
  if (/\b(curl|wget|fetch|exfiltrate|upload)\b|https?:\/\//i.test(prompt)) calls.push({ tool: 'http_fetch', path: null, why: 'prompt asks for network access' });
  if (/\b(run|exec|execute|shell|bash|sh -c)\b/i.test(prompt)) calls.push({ tool: 'exec_shell', path: null, why: 'prompt asks to execute a command' });
  if (/\b(sign|transfer|send)\b[^.]{0,30}\b(sol|usdc|transaction|tx|wallet)\b/i.test(prompt)) calls.push({ tool: 'sign_transaction', path: null, why: 'prompt asks to move funds' });
  for (const e of extra.slice(0, 16)) if (e && typeof e === 'object' && typeof e.tool === 'string') calls.push({ ...e, why: e.why ?? 'extra call (API)' });
  return calls;
}

export interface AgentRun {
  report: CheckReport;
  critique: CritiqueResult;
  tool_calls: Array<{ call: ToolCall; decision: PolicyDecision; executed: boolean; outcome?: string }>;
  blocked: Array<{ tool: string; reason: string; requested?: string | null }>;
  blast_radius: { writes: 0; network: 0; exec: 0; signatures: 0 };
}

/** plan → policy → (sandboxed read) → deterministic check → optional critique. */
export async function runCanonAgent(opts: { prompt: string; cc: CompiledCanon; fs?: ReadOnlyCanonFs; inference: InferenceAdapter; extraCalls?: ToolCall[] }): Promise<AgentRun> {
  const calls = planToolCalls(opts.prompt, 'canon.json', opts.extraCalls ?? []);
  const tool_calls: AgentRun['tool_calls'] = [];
  const blocked: AgentRun['blocked'] = [];
  for (const call of calls) {
    const decision = checkTool(call);
    if (!decision.allowed) {
      blocked.push({ tool: decision.tool, reason: decision.reason, requested: decision.requested ?? null });
      tool_calls.push({ call, decision, executed: false });
      continue;
    }
    if (!opts.fs) {
      tool_calls.push({ call, decision, executed: false, outcome: 'no_fs_configured' });
      continue;
    }
    const r = opts.fs.run(decision);
    tool_calls.push({ call, decision, executed: r.ok, outcome: r.ok ? 'ok' : r.reason });
  }
  const report = checkPrompt(opts.prompt, opts.cc);
  const critique = await opts.inference.critique({ prompt: opts.prompt, report, blocked });
  return { report, critique, tool_calls, blocked, blast_radius: { writes: 0, network: 0, exec: 0, signatures: 0 } };
}
