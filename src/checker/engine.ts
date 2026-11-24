import type { EntityKind, Rule, Severity } from '../schema/types.js';
import { hashCanonical, sha256Hex } from '../schema/hash.js';
import type { CompiledCanon } from './compile.js';
import { type Clause, type Span, containsPhrase, escapeRegex, phraseRegex, span, splitClauses, wordSet } from './text.js';

export const MAX_PROMPT_CHARS = 8000;
const MAX_HITS_PER_RULE = 5;

export class PromptTooLongError extends Error {
  readonly code = 'prompt_too_long';
  constructor(readonly length: number) {
    super(`prompt is ${length} chars; max ${MAX_PROMPT_CHARS}`);
  }
}

export interface Mention {
  key: string;
  kind: EntityKind;
  start: number;
  end: number;
}

export interface Violation {
  rule: string;
  type: Rule['type'] | 'unknown_character' | 'unknown_location';
  severity: Severity;
  detail: string;
  fix?: string;
  evidence_span: Span;
}

export interface CheckReport {
  verdict: 'PASS' | 'REVISE';
  /** true when any high-severity violation exists (callers may hard-block). */
  blocking: boolean;
  canon: { id: string; version: string; hash: string };
  prompt_sha256: string;
  mentioned: { characters: string[]; locations: string[]; items: string[] };
  violations: Violation[];
  counts: Record<Severity, number>;
  rules_evaluated: number;
  /** Deterministic digest of (canon hash, prompt hash, violations). Safe to anchor on-chain. */
  report_hash: string;
}

/** Non-overlapping entity mentions, longest name wins. */
export function findMentions(text: string, cc: CompiledCanon): Mention[] {
  const taken: Array<[number, number]> = [];
  const out: Mention[] = [];
  for (const m of cc.matchers) {
    m.re.lastIndex = 0;
    let hit: RegExpExecArray | null;
    while ((hit = m.re.exec(text))) {
      const s = hit.index;
      const e = s + hit[0].length;
      if (taken.some(([a, b]) => s < b && e > a)) continue;
      taken.push([s, e]);
      out.push({ key: m.key, kind: m.kind, start: s, end: e });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

interface ClauseCtx {
  clause: Clause;
  mentions: Mention[];
  explicitChars: string[];
  /** explicit characters, or the single carried-over antecedent when only a pronoun names them */
  subjects: string[];
  locations: string[];
  words: Set<string>;
}

function buildContexts(text: string, cc: CompiledCanon, mentions: Mention[]): ClauseCtx[] {
  const ctxs: ClauseCtx[] = [];
  let antecedent: string | null = null;
  for (const clause of splitClauses(text)) {
    const ms = mentions.filter((m) => m.start >= clause.start && m.end <= clause.end);
    const explicitChars = [...new Set(ms.filter((m) => m.kind === 'characters').map((m) => m.key))];
    const words = wordSet(clause.lower);
    let subjects = explicitChars;
    if (!explicitChars.length && antecedent) {
      const pron = cc.entities.get(antecedent)?.entity.pronouns ?? [];
      if (pron.some((p) => words.has(p.toLowerCase()))) subjects = [antecedent];
    }
    if (explicitChars.length === 1) antecedent = explicitChars[0]!;
    else if (explicitChars.length > 1) antecedent = null;
    const locations = [...new Set(ms.filter((m) => m.kind === 'locations').map((m) => m.key))];
    ctxs.push({ clause, mentions: ms, explicitChars, subjects, locations, words });
  }
  return ctxs;
}

function clauseSpan(text: string, c: Clause): Span {
  return span(text, c.start, c.end);
}

function mentionsKey(ctx: ClauseCtx, key: string): boolean {
  return ctx.mentions.some((m) => m.key === key);
}

type RuleFn = (rule: any, text: string, ctxs: ClauseCtx[], cc: CompiledCanon) => Omit<Violation, 'rule' | 'type' | 'severity' | 'fix'>[];

const IMPL: Record<Rule['type'], RuleFn> = {
  side_lock(rule, text, ctxs, cc) {
    const opposite = rule.side === 'left' ? 'right' : 'left';
    const parts = (rule.body_parts as string[]).map((p) => escapeRegex(p.toLowerCase()) + '(?:s|es)?').join('|');
    const wrong = new RegExp(`(?<![\\p{L}])${opposite}\\s+(?:[\\p{L}'-]+\\s+){0,2}?(?:${parts})(?![\\p{L}])`, 'iu');
    const isEntity = cc.entities.has(rule.subject);
    const out = [];
    for (const ctx of ctxs) {
      const present = isEntity ? mentionsKey(ctx, rule.subject) : containsPhrase(ctx.clause.lower, rule.subject);
      if (!present) continue;
      const m = wrong.exec(ctx.clause.text);
      if (m) out.push({ detail: rule.message, evidence_span: clauseSpan(text, ctx.clause) });
    }
    return out;
  },

  attribute_lock(rule, text, ctxs, cc) {
    const vocab = (rule.vocabulary as string[]).map((v) => v.toLowerCase());
    const allowed = new Set((rule.allowed as string[]).map((v) => v.toLowerCase()));
    const re = new RegExp(`(?<![\\p{L}])(${vocab.map(escapeRegex).join('|')})[\\s-]+${escapeRegex(rule.noun.toLowerCase())}(?![\\p{L}])`, 'giu');
    // characters that have a lock on this noun: attribution is only safe when exactly one is in scope
    const lockedForNoun = new Set(cc.rules.filter((r) => r.type === 'attribute_lock' && r.noun.toLowerCase() === rule.noun.toLowerCase()).map((r: any) => r.entity));
    const out = [];
    for (const ctx of ctxs) {
      const inScope = ctx.subjects.filter((s) => lockedForNoun.has(s));
      if (inScope.length !== 1 || inScope[0] !== rule.entity) continue;
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(ctx.clause.text))) {
        if (!allowed.has(m[1]!.toLowerCase())) {
          const s = ctx.clause.start + m.index;
          out.push({ detail: `${rule.message} Found "${m[0]}".`, evidence_span: span(text, s, s + m[0].length) });
        }
      }
    }
    return out;
  },

  exclusive_trait(rule, text, ctxs) {
    const out = [];
    for (const ctx of ctxs) {
      if (!(rule.phrases as string[]).some((p) => containsPhrase(ctx.clause.lower, p))) continue;
      const subjects = ctx.subjects;
      if (!subjects.length || subjects.includes(rule.owner)) continue;
      out.push({ detail: `${rule.message} Attributed here to ${subjects.join(', ')}.`, evidence_span: clauseSpan(text, ctx.clause) });
    }
    return out;
  },

  forbidden_term(rule, text, ctxs) {
    const res: RegExp[] = [...((rule.terms as string[] | undefined) ?? []).map((t) => phraseRegex(t)), ...((rule.patterns as string[] | undefined) ?? []).map((p) => new RegExp(p, 'giu'))];
    const unless = (rule.unless as string[] | undefined) ?? [];
    const out = [];
    for (const ctx of ctxs) {
      if (unless.some((u) => containsPhrase(ctx.clause.lower, u))) continue;
      for (const re of res) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(ctx.clause.text))) {
          if (!m[0].length) {
            re.lastIndex++;
            continue;
          }
          const s = ctx.clause.start + m.index;
          out.push({ detail: `${rule.message} Found "${m[0]}".`, evidence_span: span(text, s, s + m[0].length) });
          if (!re.global) break;
        }
      }
    }
    // de-duplicate overlapping hits from term + pattern lists
    return out.filter((v, i, a) => a.findIndex((w) => w.evidence_span.start === v.evidence_span.start) === i);
  },

  location_lock(rule, text, ctxs, cc) {
    const allowed = new Set(rule.allowed_locations as string[]);
    const out = [];
    for (const ctx of ctxs) {
      const present = cc.entities.get(rule.entity)?.kind === 'characters' ? ctx.subjects.includes(rule.entity) : mentionsKey(ctx, rule.entity);
      if (!present) continue;
      const bad = ctx.locations.filter((l) => !allowed.has(l));
      if (bad.length && !ctx.locations.some((l) => allowed.has(l))) {
        const name = bad.map((b) => cc.entities.get(b)!.entity.display_name).join(', ');
        out.push({ detail: `${rule.message} Placed in: ${name}.`, evidence_span: clauseSpan(text, ctx.clause) });
      }
    }
    return out;
  },

  status_lock(rule, text, ctxs) {
    const framing = rule.framing as string[];
    // a scene-level frame ("Flashback: …") in the first clause covers the whole prompt
    const sceneFramed = ctxs[0] ? framing.some((f) => new RegExp(`^\\s*${escapeRegex(f)}\\s*:`, 'iu').test(text)) : false;
    if (sceneFramed) return [];
    const out = [];
    for (const ctx of ctxs) {
      if (!ctx.explicitChars.includes(rule.entity)) continue;
      if (framing.some((f) => containsPhrase(ctx.clause.lower, f))) continue;
      out.push({ detail: rule.message, evidence_span: clauseSpan(text, ctx.clause) });
    }
    return out;
  },
};

function unknownTags(text: string, cc: CompiledCanon): Violation[] {
  const out: Violation[] = [];
  const checkPrefix = (prefix: string, kind: EntityKind, type: 'unknown_character' | 'unknown_location') => {
    const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegex(prefix)}([\\p{L}][\\p{L}\\p{N}_-]{0,63})`, 'gu');
    for (const m of text.matchAll(re)) {
      const tok = m[1]!;
      if (kind === 'locations' && /^[0-9a-f]{3,8}$/i.test(tok)) continue; // hex colours
      const key = cc.tagIndex.get(tok.toLowerCase().replace(/[\s-]+/g, '_'));
      if (key && cc.entities.get(key)!.kind === kind) continue;
      const known = [...cc.entities].filter(([, v]) => v.kind === kind).map(([k]) => prefix + k);
      out.push({
        rule: type,
        type,
        severity: 'high',
        detail: `${prefix}${tok} is not a known ${kind.slice(0, -1)} in this canon (known: ${known.slice(0, 8).join(', ')}${known.length > 8 ? ', …' : ''}).`,
        fix: `use a canon tag or register the ${kind.slice(0, -1)} first`,
        evidence_span: span(text, m.index!, m.index! + m[0].length),
      });
    }
  };
  checkPrefix(cc.charPrefix, 'characters', 'unknown_character');
  checkPrefix(cc.locPrefix, 'locations', 'unknown_location');
  return out;
}

const ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/**
 * Deterministic continuity check. Pure function of (prompt, compiled canon):
 * no I/O, no clock, no randomness, no LLM. Same input → byte-identical report.
 */
export function checkPrompt(prompt: unknown, cc: CompiledCanon): CheckReport {
  const text = String(prompt ?? '').normalize('NFC');
  if (text.length > MAX_PROMPT_CHARS) throw new PromptTooLongError(text.length);
  const mentions = findMentions(text, cc);
  const ctxs = buildContexts(text, cc, mentions);
  const violations: Violation[] = [];
  for (const rule of cc.rules) {
    const hits = IMPL[rule.type](rule, text, ctxs, cc).slice(0, MAX_HITS_PER_RULE);
    for (const h of hits) violations.push({ rule: rule.id, type: rule.type, severity: rule.severity, ...(rule.fix ? { fix: rule.fix } : {}), ...h });
  }
  violations.push(...unknownTags(text, cc));
  violations.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.evidence_span.start - b.evidence_span.start || a.rule.localeCompare(b.rule));
  const counts = { high: 0, medium: 0, low: 0 } as Record<Severity, number>;
  for (const v of violations) counts[v.severity]++;
  const byKind = (k: EntityKind) => [...new Set(mentions.filter((m) => m.kind === k).map((m) => m.key))];
  const prompt_sha256 = sha256Hex(text);
  const core = { canon_hash: cc.hash, prompt_sha256, violations };
  return {
    verdict: violations.length ? 'REVISE' : 'PASS',
    blocking: counts.high > 0,
    canon: { id: cc.canon.id, version: cc.canon.version, hash: cc.hash },
    prompt_sha256,
    mentioned: { characters: byKind('characters'), locations: byKind('locations'), items: byKind('items') },
    violations,
    counts,
    rules_evaluated: cc.rules.length + 2,
    report_hash: hashCanonical(core),
  };
}
