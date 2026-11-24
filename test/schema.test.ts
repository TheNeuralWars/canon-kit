import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { validateCanon, assertCanon, unsafeRegexReason, canonicalize, hashCanonical } from '../src/schema/index.js';
import { sampleJson } from './helpers.js';

const issuesOf = (v: unknown) => {
  const r = validateCanon(v);
  assert.equal(r.ok, false, 'expected invalid');
  return (r as { issues: Array<{ path: string; message: string }> }).issues;
};
const mutate = (fn: (c: any) => void) => {
  const c = sampleJson();
  fn(c);
  return c;
};

describe('schema: sample canon', () => {
  test('the shipped sample validates and is declared fictional', () => {
    const r = validateCanon(sampleJson());
    assert.equal(r.ok, true);
    assert.equal((r as any).canon.fictional, true);
    assert.deepEqual((r as any).warnings, []);
  });
  test('assertCanon throws a readable error listing paths', () => {
    assert.throws(() => assertCanon({ schema: 'nope' }), /\$\.schema: must be "canon-kit\/canon@1"/);
  });
  test('non-object input is rejected', () => {
    assert.equal(issuesOf([])[0]!.path, '$');
  });
});

describe('schema: structural errors', () => {
  test('bad entity id', () => assert.ok(issuesOf(mutate((c) => (c.entities.characters['Bad-Key'] = { display_name: 'X Y' }))).some((i) => /entity id must match/.test(i.message))));
  test('missing display_name', () => assert.ok(issuesOf(mutate((c) => (c.entities.locations.nowhere_land = {}))).some((i) => i.path.endsWith('display_name'))));
  test('duplicate id across kinds', () => assert.ok(issuesOf(mutate((c) => (c.entities.items.glass_harbor = { display_name: 'Harbor Token' }))).some((i) => /duplicate entity id/.test(i.message))));
  test('alias collision between entities is ambiguous', () => assert.ok(issuesOf(mutate((c) => c.entities.characters.tam_ro.aliases.push('Ivo'))).some((i) => /ambiguous/.test(i.message))));
  test('unknown rule type', () => assert.ok(issuesOf(mutate((c) => c.rules.push({ id: 'zz_rule', type: 'eval_js', severity: 'high', message: 'x' }))).some((i) => /unknown rule type/.test(i.message))));
  test('duplicate rule id', () => assert.ok(issuesOf(mutate((c) => c.rules.push({ ...c.rules[0] }))).some((i) => /duplicate rule id/.test(i.message))));
  test('bad severity', () => assert.ok(issuesOf(mutate((c) => (c.rules[0].severity = 'critical'))).some((i) => i.path.endsWith('severity'))));
  test('side_lock needs left|right', () => assert.ok(issuesOf(mutate((c) => (c.rules[0].side = 'up'))).some((i) => i.path.endsWith('.side'))));
  test('side_lock bearer must be a character', () => assert.ok(issuesOf(mutate((c) => (c.rules[0].bearer = 'glass_harbor'))).some((i) => i.path.endsWith('.bearer'))));
  test('attribute_lock allowed must be within vocabulary', () => assert.ok(issuesOf(mutate((c) => c.rules[2].allowed.push('silver'))).some((i) => /vocabulary/.test(i.message))));
  test('attribute_lock unknown entity', () => assert.ok(issuesOf(mutate((c) => (c.rules[2].entity = 'nobody_here'))).some((i) => /unknown entity/.test(i.message))));
  test('exclusive_trait owner must be a character', () => assert.ok(issuesOf(mutate((c) => (c.rules[4].owner = 'tidelamp'))).some((i) => i.path.endsWith('.owner'))));
  test('location_lock unknown location', () => assert.ok(issuesOf(mutate((c) => c.rules[8].allowed_locations.push('moon_base'))).some((i) => /unknown location/.test(i.message))));
  test('forbidden_term needs terms or patterns', () => assert.ok(issuesOf(mutate((c) => c.rules.push({ id: 'empty_ban', type: 'forbidden_term', severity: 'low', message: 'x' }))).some((i) => /terms and\/or patterns/.test(i.message))));
  test('status_lock on a living character only warns', () => {
    const r = validateCanon(mutate((c) => (c.rules[9].entity = 'tam_ro')));
    assert.equal(r.ok, true);
    assert.ok((r as any).warnings.some((w: any) => /not marked/.test(w.message)));
  });
});

describe('schema: regex screening (ReDoS)', () => {
  for (const [src, why] of [
    ['(a+)+$', /nested quantifiers/],
    ['(\\w*)*x', /nested quantifiers/],
    ['(.+){2,}', /nested quantifiers/],
    ['(a)\\1', /backreferences/],
    ['(?<=x)y', /lookbehind/],
    ['x'.repeat(201), /longer than/],
    ['([a-z', /does not compile/],
  ] as const) {
    test(`rejects ${src.slice(0, 16)}`, () => assert.match(unsafeRegexReason(src) ?? '', why));
  }
  test('accepts simple bounded patterns', () => {
    assert.equal(unsafeRegexReason('\\belectric(al|ity)?\\b'), null);
    assert.equal(unsafeRegexReason('\\blight ?bulbs?\\b'), null);
  });
  test('unsafe pattern inside a canon fails validation', () => assert.ok(issuesOf(mutate((c) => c.rules[6].patterns.push('(x+)+y'))).some((i) => /nested/.test(i.message))));
});

describe('schema: canonical hash', () => {
  test('key order does not change the hash', () => {
    assert.equal(hashCanonical({ b: 1, a: [1, { d: 2, c: 3 }] }), hashCanonical({ a: [1, { c: 3, d: 2 }], b: 1 }));
  });
  test('content change changes the hash', () => {
    const a = sampleJson();
    const b = sampleJson();
    b.entities.characters.ivo_marr.attributes.eyes = 'green';
    assert.notEqual(hashCanonical(a), hashCanonical(b));
  });
  test('unicode is NFC-normalised before hashing', () => {
    assert.equal(canonicalize('e\u0301'), canonicalize('\u00e9'));
  });
  test('undefined members are dropped, non-finite numbers rejected', () => {
    assert.equal(canonicalize({ a: undefined, b: 1 }), '{"b":1}');
    assert.throws(() => canonicalize({ n: Number.NaN }), /non-finite/);
  });
  test('hash format is sha256:<64 hex>', () => assert.match(hashCanonical(sampleJson()), /^sha256:[0-9a-f]{64}$/));
});
