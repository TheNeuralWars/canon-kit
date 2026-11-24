import type { CanonBundle, Entity, EntityKind, Rule, SchemaIssue } from './types.js';
import { SCHEMA_ID } from './types.js';

const KEY_RE = /^[a-z][a-z0-9_]{1,63}$/;
const SEVERITIES = new Set(['high', 'medium', 'low']);
const RULE_TYPES = new Set(['side_lock', 'attribute_lock', 'exclusive_trait', 'forbidden_term', 'location_lock', 'status_lock']);
export const LIMITS = Object.freeze({ entities: 500, rules: 500, phrase: 80, message: 400, regex: 200, listItems: 64 });

/**
 * Screens a regex source for shapes known to cause catastrophic backtracking
 * (nested quantifiers, backreferences, lookbehind) and checks it compiles.
 * Returns an error string or null.
 */
export function unsafeRegexReason(src: string): string | null {
  if (typeof src !== 'string' || !src.length) return 'empty pattern';
  if (src.length > LIMITS.regex) return `pattern longer than ${LIMITS.regex} chars`;
  if (/\\[1-9]|\\k</.test(src)) return 'backreferences are not allowed';
  if (/\(\?<[=!]/.test(src)) return 'lookbehind is not allowed';
  // a quantified group that itself contains a quantifier: (a+)+, (\w*)*, (x+){2,}
  if (/\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*[+*{]/.test(src)) return 'nested quantifiers are not allowed';
  try {
    new RegExp(src, 'iu');
  } catch (e) {
    return 'does not compile: ' + (e as Error).message;
  }
  return null;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isStr(v: unknown, max = Infinity): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= max;
}
function strList(v: unknown, issues: SchemaIssue[], path: string, { min = 1, max = LIMITS.phrase as number }: { min?: number; max?: number } = {}): string[] {
  if (!Array.isArray(v)) {
    issues.push({ path, message: 'must be an array of strings' });
    return [];
  }
  if (v.length < min) issues.push({ path, message: `needs at least ${min} item(s)` });
  if (v.length > LIMITS.listItems) issues.push({ path, message: `at most ${LIMITS.listItems} items` });
  v.forEach((s, i) => {
    if (!isStr(s, max)) issues.push({ path: `${path}[${i}]`, message: `must be a non-empty string ≤ ${max} chars` });
  });
  return v.filter((s): s is string => typeof s === 'string');
}

function validateEntity(e: unknown, path: string, issues: SchemaIssue[]): void {
  if (!isObj(e)) {
    issues.push({ path, message: 'must be an object' });
    return;
  }
  if (!isStr(e.display_name, LIMITS.phrase)) issues.push({ path: `${path}.display_name`, message: 'required non-empty string' });
  if (e.aliases !== undefined) strList(e.aliases, issues, `${path}.aliases`, { min: 0 });
  if (e.pronouns !== undefined) strList(e.pronouns, issues, `${path}.pronouns`, { min: 0, max: 12 });
  if (e.attributes !== undefined) {
    if (!isObj(e.attributes)) issues.push({ path: `${path}.attributes`, message: 'must be an object of strings' });
    else for (const [k, v] of Object.entries(e.attributes)) if (!isStr(v, LIMITS.phrase)) issues.push({ path: `${path}.attributes.${k}`, message: 'must be a non-empty string' });
  }
  if (e.status !== undefined && e.status !== 'active' && e.status !== 'deceased') issues.push({ path: `${path}.status`, message: 'must be "active" or "deceased"' });
}

/** Normalised names an entity answers to (display name, aliases, key words). */
export function entityNames(key: string, e: Entity): string[] {
  const out = new Set<string>([key.replace(/_/g, ' '), e.display_name.toLowerCase()]);
  for (const a of e.aliases ?? []) out.add(a.toLowerCase());
  return [...out].map((s) => s.trim()).filter((s) => s.length >= 3);
}

export type ValidationResult = { ok: true; canon: CanonBundle; warnings: SchemaIssue[] } | { ok: false; issues: SchemaIssue[] };

/** Validates an untrusted JSON value against canon schema v1, including cross-references. */
export function validateCanon(input: unknown): ValidationResult {
  const issues: SchemaIssue[] = [];
  const warnings: SchemaIssue[] = [];
  if (!isObj(input)) return { ok: false, issues: [{ path: '$', message: 'canon must be a JSON object' }] };
  if (input.schema !== SCHEMA_ID) issues.push({ path: '$.schema', message: `must be "${SCHEMA_ID}"` });
  for (const f of ['id', 'title', 'version'] as const) if (!isStr(input[f], 120)) issues.push({ path: `$.${f}`, message: 'required non-empty string' });

  const ents = input.entities;
  const all = new Map<string, { kind: EntityKind; e: Entity }>();
  if (!isObj(ents)) issues.push({ path: '$.entities', message: 'required object with characters and locations' });
  else {
    for (const kind of ['characters', 'locations', 'items'] as const) {
      const group = ents[kind];
      if (group === undefined && kind === 'items') continue;
      if (!isObj(group)) {
        issues.push({ path: `$.entities.${kind}`, message: 'must be an object keyed by entity id' });
        continue;
      }
      for (const [key, e] of Object.entries(group)) {
        const p = `$.entities.${kind}.${key}`;
        if (!KEY_RE.test(key)) issues.push({ path: p, message: 'entity id must match ^[a-z][a-z0-9_]{1,63}$' });
        if (all.has(key)) issues.push({ path: p, message: `duplicate entity id (also in ${all.get(key)!.kind})` });
        validateEntity(e, p, issues);
        if (isObj(e)) all.set(key, { kind, e: e as unknown as Entity });
      }
    }
    if (all.size > LIMITS.entities) issues.push({ path: '$.entities', message: `at most ${LIMITS.entities} entities` });
    // alias collisions make mentions ambiguous → reject
    const owner = new Map<string, string>();
    for (const [key, { e }] of all) {
      if (typeof e.display_name !== 'string') continue;
      for (const n of entityNames(key, e)) {
        const prev = owner.get(n);
        if (prev && prev !== key) issues.push({ path: `$.entities.*.${key}`, message: `name "${n}" is ambiguous (also used by ${prev})` });
        else owner.set(n, key);
      }
    }
  }

  const has = (k: unknown, kinds?: EntityKind[]): boolean => typeof k === 'string' && all.has(k) && (!kinds || kinds.includes(all.get(k)!.kind));
  const rules = input.rules;
  if (!Array.isArray(rules)) issues.push({ path: '$.rules', message: 'must be an array' });
  else {
    if (rules.length > LIMITS.rules) issues.push({ path: '$.rules', message: `at most ${LIMITS.rules} rules` });
    const ids = new Set<string>();
    rules.forEach((r: unknown, i) => {
      const p = `$.rules[${i}]`;
      if (!isObj(r)) return issues.push({ path: p, message: 'must be an object' });
      if (!isStr(r.id, 64) || !KEY_RE.test(r.id)) issues.push({ path: `${p}.id`, message: 'rule id must match ^[a-z][a-z0-9_]{1,63}$' });
      else if (ids.has(r.id)) issues.push({ path: `${p}.id`, message: `duplicate rule id "${r.id}"` });
      else ids.add(r.id);
      if (!RULE_TYPES.has(r.type as string)) return issues.push({ path: `${p}.type`, message: `unknown rule type "${String(r.type)}"` });
      if (!SEVERITIES.has(r.severity as string)) issues.push({ path: `${p}.severity`, message: 'must be high | medium | low' });
      if (!isStr(r.message, LIMITS.message)) issues.push({ path: `${p}.message`, message: 'required non-empty string' });
      if (r.fix !== undefined && !isStr(r.fix, LIMITS.message)) issues.push({ path: `${p}.fix`, message: 'must be a non-empty string' });
      const rule = r as unknown as Rule;
      switch (rule.type) {
        case 'side_lock':
          if (!isStr(rule.subject, LIMITS.phrase)) issues.push({ path: `${p}.subject`, message: 'required' });
          if (rule.bearer !== undefined && !has(rule.bearer, ['characters'])) issues.push({ path: `${p}.bearer`, message: 'must reference a character' });
          if (rule.side !== 'left' && rule.side !== 'right') issues.push({ path: `${p}.side`, message: 'must be left | right' });
          strList(rule.body_parts, issues, `${p}.body_parts`);
          break;
        case 'attribute_lock': {
          if (!has(rule.entity)) issues.push({ path: `${p}.entity`, message: `unknown entity "${String(rule.entity)}"` });
          if (!isStr(rule.noun, 40)) issues.push({ path: `${p}.noun`, message: 'required' });
          const allowed = strList(rule.allowed, issues, `${p}.allowed`);
          const vocab = strList(rule.vocabulary, issues, `${p}.vocabulary`);
          for (const a of allowed) if (!vocab.map((v) => v.toLowerCase()).includes(a.toLowerCase())) issues.push({ path: `${p}.allowed`, message: `"${a}" must also be listed in vocabulary` });
          break;
        }
        case 'exclusive_trait':
          if (!has(rule.owner, ['characters'])) issues.push({ path: `${p}.owner`, message: 'must reference a character' });
          strList(rule.phrases, issues, `${p}.phrases`);
          break;
        case 'forbidden_term': {
          const terms = rule.terms === undefined ? [] : strList(rule.terms, issues, `${p}.terms`);
          const pats = rule.patterns === undefined ? [] : strList(rule.patterns, issues, `${p}.patterns`, { max: LIMITS.regex });
          if (!terms.length && !pats.length) issues.push({ path: p, message: 'needs terms and/or patterns' });
          pats.forEach((src, j) => {
            const why = unsafeRegexReason(src);
            if (why) issues.push({ path: `${p}.patterns[${j}]`, message: why });
          });
          if (rule.unless !== undefined) strList(rule.unless, issues, `${p}.unless`);
          break;
        }
        case 'location_lock':
          if (!has(rule.entity, ['characters', 'items'])) issues.push({ path: `${p}.entity`, message: 'must reference a character or item' });
          strList(rule.allowed_locations, issues, `${p}.allowed_locations`).forEach((l, j) => {
            if (!has(l, ['locations'])) issues.push({ path: `${p}.allowed_locations[${j}]`, message: `unknown location "${l}"` });
          });
          break;
        case 'status_lock':
          if (!has(rule.entity, ['characters'])) issues.push({ path: `${p}.entity`, message: 'must reference a character' });
          else if (all.get(rule.entity)!.e.status !== 'deceased') warnings.push({ path: `${p}.entity`, message: `"${rule.entity}" is not marked status: "deceased"` });
          strList(rule.framing, issues, `${p}.framing`);
          break;
      }
    });
  }
  if (input.fictional === undefined) warnings.push({ path: '$.fictional', message: 'not declared; sample canons should set fictional: true' });
  return issues.length ? { ok: false, issues } : { ok: true, canon: input as unknown as CanonBundle, warnings };
}

/** Throws with a readable multi-line error when invalid. */
export function assertCanon(input: unknown): CanonBundle {
  const r = validateCanon(input);
  if (!r.ok) throw new Error('Invalid canon bundle:\n' + r.issues.map((i) => `  ${i.path}: ${i.message}`).join('\n'));
  return r.canon;
}
