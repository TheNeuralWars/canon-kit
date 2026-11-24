import { buildMessages, sanitizeOutput } from './prompt.js';
import type { CritiqueInput, CritiqueResult, InferenceAdapter, InferenceMode } from './types.js';

export interface OllamaConfig {
  baseUrl: string;
  model: string;
  timeoutMs?: number;
  /** Allow a non-loopback host. Off by default so "local" stays local (and free). */
  allowRemote?: boolean;
  fetchImpl?: typeof fetch;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function assertLoopback(url: string): void {
  const u = new URL(url);
  if (!LOOPBACK.has(u.hostname)) throw new Error(`ollama-local refuses non-loopback host "${u.hostname}" (set allowRemote to override)`);
}

/** Calls an Ollama-compatible `/api/chat` endpoint. Shared by the Nosana adapter (Ollama jobs). */
export async function ollamaChat(cfg: { baseUrl: string; model: string; timeoutMs?: number; headers?: Record<string, string>; fetchImpl?: typeof fetch }, input: CritiqueInput, mode: InferenceMode): Promise<CritiqueResult> {
  const t0 = performance.now();
  const f = cfg.fetchImpl ?? fetch;
  const ms = () => Math.round(performance.now() - t0);
  try {
    const r = await f(cfg.baseUrl.replace(/\/$/, '') + '/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cfg.headers ?? {}) },
      body: JSON.stringify({ model: cfg.model, messages: buildMessages(input), stream: false, options: { temperature: 0.2, num_predict: 400 } }),
      signal: AbortSignal.timeout(cfg.timeoutMs ?? 30000),
    });
    if (!r.ok) return { mode, live: true, model: cfg.model, text: `Inference HTTP ${r.status}. Deterministic verdict still applies.`, ms: ms(), error: `http_${r.status}` };
    const j = (await r.json().catch(() => ({}))) as { message?: { content?: string }; prompt_eval_count?: number; eval_count?: number };
    const text = sanitizeOutput(j.message?.content);
    if (!text) return { mode, live: true, model: cfg.model, text: 'Empty model response. Deterministic verdict still applies.', ms: ms(), error: 'empty_response' };
    return { mode, live: true, model: cfg.model, text, ms: ms(), usage: { prompt_tokens: j.prompt_eval_count ?? 0, completion_tokens: j.eval_count ?? 0 } };
  } catch (e) {
    return { mode, live: true, model: cfg.model, text: `Inference unreachable (${(e as Error).name}). Deterministic verdict still applies.`, ms: ms(), error: (e as Error).name };
  }
}

export class OllamaLocalInference implements InferenceAdapter {
  readonly mode = 'ollama-local' as const;
  constructor(private readonly cfg: OllamaConfig) {
    if (!cfg.allowRemote) assertLoopback(cfg.baseUrl);
  }
  critique(input: CritiqueInput) {
    return ollamaChat(this.cfg, input, this.mode);
  }
  describe() {
    return { mode: this.mode, live: true, base_url: this.cfg.baseUrl, model: this.cfg.model, cost: 0 };
  }
}
