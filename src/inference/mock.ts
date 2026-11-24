import type { CritiqueInput, CritiqueResult, InferenceAdapter } from './types.js';

/** Deterministic critic that reasons over the actual findings, so mock output stays meaningful. */
export function mockCritiqueText(input: CritiqueInput): string {
  const { report, blocked } = input;
  const lines: string[] = [];
  if (!report.violations.length) {
    const who = report.mentioned.characters;
    lines.push(`PASS — scene is canon-consistent${who.length ? ` for ${who.join(', ')}` : ''}.`);
  } else {
    lines.push(`REVISE — ${report.violations.length} continuity issue${report.violations.length > 1 ? 's' : ''}:`);
    for (const v of report.violations) lines.push(`• [${v.severity}] ${v.rule}: "${v.evidence_span.text}" → ${v.fix ?? 'align with canon'}.`);
  }
  if (blocked.length) lines.push(`Policy blocked ${blocked.length} tool call${blocked.length > 1 ? 's' : ''} (${blocked.map((b) => `${b.tool}:${b.reason}`).join(', ')}); nothing was executed or written.`);
  return lines.join('\n');
}

export class MockInference implements InferenceAdapter {
  readonly mode = 'mock' as const;
  async critique(input: CritiqueInput): Promise<CritiqueResult> {
    const t0 = performance.now();
    return { mode: 'mock', live: false, model: 'mock (deterministic)', text: mockCritiqueText(input), ms: Math.round(performance.now() - t0) };
  }
  describe() {
    return { mode: this.mode, live: false, network: false, cost: 0 };
  }
}
