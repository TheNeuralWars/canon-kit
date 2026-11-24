import type { CheckReport } from '../checker/engine.js';

export type InferenceMode = 'mock' | 'ollama-local' | 'nosana';

export interface CritiqueInput {
  prompt: string;
  report: CheckReport;
  blocked: Array<{ tool: string; reason: string; requested?: string | null }>;
}

export interface CritiqueResult {
  mode: InferenceMode;
  /** true only when a real model produced the text */
  live: boolean;
  model: string;
  text: string;
  ms: number;
  error?: string;
  usage?: Record<string, number> | null;
}

/**
 * The critic only ever receives text and returns text. It has no tools, and the
 * deterministic verdict in `report` is never changed by what it says.
 */
export interface InferenceAdapter {
  readonly mode: InferenceMode;
  critique(input: CritiqueInput): Promise<CritiqueResult>;
  describe(): Record<string, unknown>;
}
