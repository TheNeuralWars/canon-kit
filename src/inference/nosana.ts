import { ollamaChat } from './ollama.js';
import { buildMessages, sanitizeOutput } from './prompt.js';
import type { CritiqueInput, CritiqueResult, InferenceAdapter } from './types.js';

/**
 * Nosana adapter. Talks to an inference endpoint served by a Nosana job
 * (Ollama `/api/chat`) or an OpenAI-compatible Nosana endpoint (`/chat/completions`).
 *
 * canon-kit NEVER posts Nosana jobs and never spends: a running Nosana endpoint
 * costs money, so this adapter refuses to make any request unless
 * `allowPaid === true` (env CANON_KIT_ALLOW_PAID_INFERENCE=1). With the guard
 * off it returns an explicit error and the deterministic verdict stands.
 */
export interface NosanaConfig {
  endpointUrl: string;
  protocol: 'ollama' | 'openai';
  model: string;
  apiKey?: string;
  allowPaid: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class NosanaInference implements InferenceAdapter {
  readonly mode = 'nosana' as const;
  constructor(private readonly cfg: NosanaConfig) {
    const u = new URL(cfg.endpointUrl);
    if (u.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(u.hostname)) throw new Error('nosana endpoint must be https');
  }

  async critique(input: CritiqueInput): Promise<CritiqueResult> {
    if (!this.cfg.allowPaid) {
      return { mode: 'nosana', live: false, model: this.cfg.model, text: 'Nosana inference is disabled (CANON_KIT_ALLOW_PAID_INFERENCE is not 1). No request was sent. Deterministic verdict still applies.', ms: 0, error: 'paid_inference_disabled' };
    }
    const headers: Record<string, string> = this.cfg.apiKey ? { authorization: `Bearer ${this.cfg.apiKey}` } : {};
    if (this.cfg.protocol === 'ollama') return ollamaChat({ ...this.cfg, baseUrl: this.cfg.endpointUrl, headers }, input, 'nosana');
    const t0 = performance.now();
    const ms = () => Math.round(performance.now() - t0);
    const f = this.cfg.fetchImpl ?? fetch;
    try {
      const r = await f(this.cfg.endpointUrl.replace(/\/$/, '') + '/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ model: this.cfg.model, messages: buildMessages(input), max_tokens: 400, temperature: 0.2 }),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 45000),
      });
      if (!r.ok) return { mode: 'nosana', live: true, model: this.cfg.model, text: `Nosana HTTP ${r.status}. Deterministic verdict still applies.`, ms: ms(), error: `http_${r.status}` };
      const j = (await r.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }>; usage?: Record<string, number> };
      const text = sanitizeOutput(j.choices?.[0]?.message?.content);
      if (!text) return { mode: 'nosana', live: true, model: this.cfg.model, text: 'Empty model response. Deterministic verdict still applies.', ms: ms(), error: 'empty_response' };
      return { mode: 'nosana', live: true, model: this.cfg.model, text, ms: ms(), usage: j.usage ?? null };
    } catch (e) {
      return { mode: 'nosana', live: true, model: this.cfg.model, text: `Nosana unreachable (${(e as Error).name}). Deterministic verdict still applies.`, ms: ms(), error: (e as Error).name };
    }
  }

  describe() {
    return { mode: this.mode, live: this.cfg.allowPaid, endpoint: new URL(this.cfg.endpointUrl).host, protocol: this.cfg.protocol, model: this.cfg.model, paid_guard: this.cfg.allowPaid ? 'OPEN' : 'closed' };
  }
}

/** Nosana job definition (schema 0.1) for hosting the critic. Written to disk, never posted by canon-kit. */
export function buildCriticJobDefinition(opts: { model?: string; image?: string } = {}) {
  const model = opts.model ?? 'gemma3:4b-it-qat';
  return {
    version: '0.1',
    type: 'container',
    meta: { trigger: 'cli', system_resources: { required_vram: 6 } },
    ops: [
      {
        type: 'container/run',
        id: 'canon-critic',
        args: {
          image: opts.image ?? 'docker.io/ollama/ollama:0.6.6',
          entrypoint: ['/bin/sh'],
          cmd: ['-c', 'ollama serve & sleep 5 && ollama pull $MODEL && tail -f /dev/null'],
          env: { MODEL: model },
          gpu: true,
          expose: 11434,
        },
      },
    ],
  };
}

/** Minimal structural validation of a Nosana job definition (per learn.nosana.com schema). */
export function validateJobDefinition(def: unknown): string[] {
  const errs: string[] = [];
  const d = def as Record<string, any>;
  if (!d || typeof d !== 'object') return ['not an object'];
  if (d.version !== '0.1') errs.push('version must be "0.1"');
  if (d.type !== 'container') errs.push('type must be "container"');
  if (!Array.isArray(d.ops) || !d.ops.length) errs.push('ops must be a non-empty array');
  const ids = new Set<string>();
  for (const [i, op] of (d.ops ?? []).entries()) {
    if (!op?.id) errs.push(`ops[${i}].id required`);
    else if (ids.has(op.id)) errs.push(`ops[${i}].id duplicate`);
    else ids.add(op.id);
    if (!['container/run', 'container/create-volume'].includes(op?.type)) errs.push(`ops[${i}].type invalid`);
    if (op?.type === 'container/run' && typeof op?.args?.image !== 'string') errs.push(`ops[${i}].args.image required`);
    const env = op?.args?.env ?? {};
    for (const [k, v] of Object.entries(env)) if (/key|secret|token|password/i.test(k) || /^(sk-|ghp_|xox)/.test(String(v))) errs.push(`ops[${i}].args.env.${k} looks like a secret — never embed secrets in a job definition`);
  }
  return errs;
}
