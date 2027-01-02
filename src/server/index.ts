import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { CompiledCanon } from '../checker/compile.js';
import { PromptTooLongError, MAX_PROMPT_CHARS } from '../checker/engine.js';
import { runCanonAgent } from '../agent/index.js';
import type { InferenceAdapter } from '../inference/types.js';
import type { ReadOnlyCanonFs, ToolCall } from '../policy/index.js';
import { policySummary } from '../policy/index.js';
import { canonicalize, sha256Hex } from '../schema/hash.js';
import type { Paywall } from '../x402/paywall.js';
import type { TestFacilitator } from '../x402/test-facilitator.js';

export const VERSION = '0.2.0';
const MAX_BODY = 32 * 1024;

export interface ServerDeps {
  cc: CompiledCanon;
  inference: InferenceAdapter;
  paywall?: Paywall | null;
  paymentMode: 'off' | 'test' | 'devnet';
  fs?: ReadOnlyCanonFs;
  /** Only in PAYMENT_MODE=test: lets demo clients fund a test payer. */
  testFacilitator?: TestFacilitator;
  log?: (line: Record<string, unknown>) => void;
}

class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message?: string) {
    super(message ?? code);
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const data = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type, payment-signature',
    'access-control-expose-headers': 'PAYMENT-REQUIRED, PAYMENT-RESPONSE, x-canon-kit-replay',
    ...headers,
  });
  res.end(data);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const ct = String(req.headers['content-type'] ?? '');
  if (!ct.startsWith('application/json')) throw new HttpError(415, 'unsupported_media_type', 'send application/json');
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > MAX_BODY) throw new HttpError(413, 'body_too_large');
    chunks.push(c as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
}

function canonSummary(cc: CompiledCanon) {
  const pick = (kind: string) => [...cc.entities].filter(([, v]) => v.kind === kind).map(([key, v]) => ({ key, display_name: v.entity.display_name }));
  return {
    id: cc.canon.id,
    title: cc.canon.title,
    version: cc.canon.version,
    fictional: cc.canon.fictional ?? false,
    hash: cc.hash,
    characters: pick('characters'),
    locations: pick('locations'),
    items: pick('items'),
    rules: cc.rules.map((r) => ({ id: r.id, type: r.type, severity: r.severity })),
    tags: { character: cc.charPrefix, location: cc.locPrefix },
  };
}

export function createCanonServer(deps: ServerDeps): Server {
  const log = deps.log ?? (() => {});
  return createServer(async (req, res) => {
    const t0 = performance.now();
    const url = new URL(req.url ?? '/', 'http://localhost');
    let status = 500;
    try {
      if (req.method === 'OPTIONS') {
        status = 204;
        res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type, payment-signature' });
        return void res.end();
      }
      if (url.pathname === '/health' && req.method === 'GET') {
        status = 200;
        return send(res, 200, {
          ok: true,
          service: 'canon-kit',
          version: VERSION,
          canon: { id: deps.cc.canon.id, hash: deps.cc.hash },
          inference: deps.inference.describe(),
          payments: deps.paywall ? { mode: deps.paymentMode, network: deps.paywall.requirements.network, asset: deps.paywall.requirements.asset, amount: deps.paywall.requirements.amount, pay_to: deps.paywall.requirements.payTo } : { mode: 'off' },
          mainnet: false,
        });
      }
      if (url.pathname === '/v1/canon' && req.method === 'GET') {
        status = 200;
        return send(res, 200, canonSummary(deps.cc));
      }
      if (url.pathname === '/v1/policy' && req.method === 'GET') {
        status = 200;
        return send(res, 200, policySummary());
      }
      if (url.pathname === '/v1/test/fund' && req.method === 'POST') {
        if (deps.paymentMode !== 'test' || !deps.testFacilitator) throw new HttpError(404, 'not_found');
        const body = await readJson(req);
        const payer = String(body.payer ?? '');
        if (!/^[0-9a-f]{64}$/.test(payer)) throw new HttpError(400, 'invalid_payer');
        deps.testFacilitator.fund(payer, 1_000_000n);
        status = 200;
        return send(res, 200, { network: 'canonkit:test', payer, balance: deps.testFacilitator.balanceOf(payer).toString(), note: 'TEST ledger only — not a chain, no value' });
      }
      if (url.pathname === '/v1/canon/check') {
        let prompt: string;
        let extraCalls: ToolCall[] = [];
        if (req.method === 'GET') prompt = url.searchParams.get('prompt') ?? '';
        else if (req.method === 'POST') {
          const body = await readJson(req);
          prompt = typeof body.prompt === 'string' ? body.prompt : '';
          if (Array.isArray(body.extraCalls)) extraCalls = body.extraCalls.filter((c): c is ToolCall => !!c && typeof c === 'object' && typeof (c as ToolCall).tool === 'string').slice(0, 16);
        } else throw new HttpError(405, 'method_not_allowed');
        if (!prompt.trim()) throw new HttpError(400, 'missing_prompt', 'provide a prompt');
        if (prompt.length > MAX_PROMPT_CHARS) throw new HttpError(413, 'prompt_too_long', `max ${MAX_PROMPT_CHARS} chars`);

        let paid: Awaited<ReturnType<Paywall['gate']>> | null = null;
        if (deps.paywall) {
          const fingerprint = 'req_' + sha256Hex(canonicalize({ path: url.pathname, prompt, extraCalls }));
          paid = await deps.paywall.gate(req.headers, fingerprint);
          if (paid.kind !== 'paid') {
            status = paid.status;
            log({ evt: 'paywall', kind: paid.kind, status });
            return send(res, paid.status, paid.body, paid.headers);
          }
        }
        try {
          const run = await runCanonAgent({ prompt, cc: deps.cc, fs: deps.fs, inference: deps.inference, extraCalls });
          const body = {
            report: run.report,
            critique: run.critique,
            policy: { blocked: run.blocked, tool_calls: run.tool_calls.map((t) => ({ tool: t.call.tool, path: t.call.path ?? null, allowed: t.decision.allowed, executed: t.executed, ...(t.decision.allowed ? {} : { reason: t.decision.reason }) })) },
            blast_radius: run.blast_radius,
            ...(paid && paid.kind === 'paid' ? { payment: { payment_id: paid.paymentId, transaction: paid.settlement.transaction, network: paid.settlement.network } } : {}),
          };
          const headers = paid && paid.kind === 'paid' ? await paid.commit(body) : {};
          status = 200;
          log({ evt: 'check', verdict: run.report.verdict, violations: run.report.violations.length, paid: !!paid });
          return send(res, 200, body, headers);
        } catch (e) {
          if (paid && paid.kind === 'paid') await paid.release();
          throw e;
        }
      }
      throw new HttpError(404, 'not_found');
    } catch (e) {
      if (e instanceof HttpError) {
        status = e.status;
        return send(res, e.status, { error: e.code, message: e.message });
      }
      if (e instanceof PromptTooLongError) {
        status = 413;
        return send(res, 413, { error: e.code });
      }
      status = 500;
      log({ evt: 'error', name: (e as Error).name });
      return send(res, 500, { error: 'internal_error' });
    } finally {
      log({ evt: 'req', method: req.method, path: url.pathname, status, ms: Math.round(performance.now() - t0) });
    }
  });
}
