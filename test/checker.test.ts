import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { checkPrompt, compileCanon, findMentions, PromptTooLongError, MAX_PROMPT_CHARS } from '../src/checker/index.js';
import { sample, rulesOf } from './helpers.js';

const check = (p: string) => checkPrompt(p, sample);

describe('checker: PASS paths', () => {
  test('a canon-consistent scene passes with no violations', () => {
    const r = check('Ivo Marr walks the Glass Harbor at dusk, the Tidelamp in his left hand. His grey eyes catch the tide-glass.');
    assert.equal(r.verdict, 'PASS');
    assert.equal(r.blocking, false);
    assert.deepEqual(r.mentioned.characters, ['ivo_marr']);
    assert.deepEqual(r.mentioned.locations, ['glass_harbor']);
    assert.deepEqual(r.mentioned.items, ['tidelamp']);
  });
  test('report carries canon id, version and hash', () => {
    const r = check('Tam Ro winds a clock in the Spire.');
    assert.deepEqual(r.canon, { id: 'lantern-accord-sample', version: '1.0.0', hash: sample.hash });
  });
});

describe('checker: side_lock', () => {
  test('Tidelamp in the right hand is flagged high', () => {
    const r = check('Ivo raises the Tidelamp in his right hand.');
    assert.deepEqual(rulesOf(r), ['tidelamp_left_hand']);
    assert.equal(r.violations[0]!.severity, 'high');
    assert.equal(r.blocking, true);
  });
  test('tolerates up to two words between side and body part', () => {
    assert.deepEqual(rulesOf(check('Ivo grips the tide lamp in his right gloved hand.')), ['tidelamp_left_hand']);
  });
  test('literal-phrase subject (salt-burn) on the wrong side', () => {
    assert.deepEqual(rulesOf(check('Sela Quen rolls up her sleeve; the salt-burn on her left forearm is raw.')), ['sela_saltburn_right_forearm']);
  });
  test('correct side passes', () => assert.equal(check('The salt-burn on her right forearm aches as Sela Quen steers.').verdict, 'PASS'));
  test('evidence is scoped to the offending clause only', () => {
    const r = check('Ivo crosses the harbor. He lifts the Tidelamp in his right hand.');
    assert.equal(r.violations[0]!.evidence_span.text, 'He lifts the Tidelamp in his right hand');
  });
});

describe('checker: attribute_lock + pronoun carry-over', () => {
  test('wrong eye colour on a named character', () => {
    const r = check('Sela Quen turns, her blue eyes hard.');
    assert.deepEqual(rulesOf(r), ['sela_eye_color']);
    assert.equal(r.violations[0]!.evidence_span.text, 'blue eyes');
  });
  test('pronoun in the next sentence carries the single antecedent', () => {
    assert.deepEqual(rulesOf(check('Ivo Marr waits by the water. His green eyes narrow.')), ['ivo_eye_color']);
  });
  test('pronoun that does not match the antecedent does not carry', () => {
    assert.equal(check('Ivo Marr waits by the water. Her green eyes narrow.').verdict, 'PASS');
  });
  test('two locked characters in one clause → attribution is ambiguous, no false positive', () => {
    assert.equal(check('Ivo and Sela trade a look, green eyes everywhere.').verdict, 'PASS');
  });
  test('allowed spelling variant passes', () => assert.equal(check('Ivo Marr blinks his gray eyes.').verdict, 'PASS'));
});

describe('checker: exclusive_trait', () => {
  test('tide coat on someone else is flagged', () => {
    const r = check('Ivo wears the sea-green coat into the storm.');
    assert.deepEqual(rulesOf(r), ['tide_coat_owner']);
    assert.match(r.violations[0]!.detail, /ivo_marr/);
  });
  test('owner wearing it passes', () => assert.equal(check('Sela Quen buttons her tide coat.').verdict, 'PASS'));
  test('trait with no character subject is not attributed', () => assert.equal(check('A tide coat hangs on a hook.').verdict, 'PASS'));
});

describe('checker: forbidden_term', () => {
  test('terms are word-bounded (no "gun" in "gunwale")', () => {
    assert.equal(check('Sela Quen leans on the gunwale.').verdict, 'PASS');
    assert.deepEqual(rulesOf(check('Sela Quen draws a pistol.')), ['no_firearms']);
  });
  test('regex patterns fire', () => assert.deepEqual(rulesOf(check('Neon spills over the Drowned Market.')), ['no_electric_light']));
  test('unless phrase in the same clause excuses the hit', () => {
    assert.equal(check('Wide shot of the harbor, no readable text anywhere.').verdict, 'PASS');
    assert.deepEqual(rulesOf(check('A shop sign with readable text.')), ['no_onscreen_text']);
  });
  test('hits per rule are capped at 5', () => {
    const r = check(Array.from({ length: 9 }, () => 'a pistol.').join(' '));
    assert.equal(r.violations.filter((v) => v.rule === 'no_firearms').length, 5);
  });
});

describe('checker: location_lock + longest-match mentions', () => {
  test('Warden outside the Spire is flagged', () => {
    const r = check('Warden Oskel walks through the Drowned Market.');
    assert.deepEqual(rulesOf(r), ['warden_never_leaves_spire']);
    assert.match(r.violations[0]!.detail, /Drowned Market/);
  });
  test('Warden inside the Spire passes', () => assert.equal(check('The Warden winds the great clock in the Spire of Hours.').verdict, 'PASS'));
  test('"the harbor pilot" is a character alias, not the harbor location', () => {
    const ms = findMentions('Warden Oskel speaks with the harbor pilot in the Spire.', sample);
    assert.deepEqual(ms.map((m) => m.key), ['warden_oskel', 'sela_quen', 'spire_of_hours']);
    assert.equal(check('Warden Oskel speaks with the harbor pilot in the Spire.').verdict, 'PASS');
  });
});

describe('checker: status_lock', () => {
  test('a deceased character acting in the present is flagged', () => assert.deepEqual(rulesOf(check('Mother Kestrel crosses the quarter at noon.')), ['kestrel_is_deceased']));
  test('framing in the clause excuses it', () => assert.equal(check('Ivo remembers Mother Kestrel singing at the harbor.').verdict, 'PASS'));
  test('scene-level "Flashback:" header covers the whole prompt', () => assert.equal(check('Flashback: Mother Kestrel lights the first lamp. Kestrel smiles.').verdict, 'PASS'));
});

describe('checker: tags', () => {
  test('unknown @character and #location are flagged high', () => {
    const r = check('@ghost_x meets @tam_ro in #moon_base.');
    assert.deepEqual(rulesOf(r).sort(), ['unknown_character', 'unknown_location']);
    assert.ok(r.violations.every((v) => v.severity === 'high'));
  });
  test('known tags by key or display name resolve', () => assert.equal(check('@ivo_marr and @Sela_Quen meet in #glass_harbor.').verdict, 'PASS'));
  test('emails and hex colours are not tags', () => assert.equal(check('Grade toward #1a2b3c; credits to fan@example.com.').verdict, 'PASS'));
});

describe('checker: report properties', () => {
  test('deterministic: same input → identical report_hash', () => {
    const p = 'Ivo raises the Tidelamp in his right hand. A pistol gleams.';
    assert.equal(check(p).report_hash, check(p).report_hash);
    assert.deepEqual(check(p), check(p));
  });
  test('different prompt → different report_hash', () => assert.notEqual(check('Tam Ro naps.').report_hash, check('Tam Ro sleeps.').report_hash));
  test('violations sorted high → medium → low', () => {
    const r = check('Ivo Marr has blue eyes. Neon hums. Ivo holds the Tidelamp in his right hand.');
    assert.deepEqual(r.violations.map((v) => v.severity), ['high', 'medium', 'low']);
    assert.deepEqual(r.counts, { high: 1, medium: 1, low: 1 });
  });
  test('evidence spans index into the original prompt', () => {
    const p = 'Calm night.   Sela Quen draws a pistol.';
    const v = check(p).violations[0]!;
    assert.equal(p.slice(v.evidence_span.start, v.evidence_span.end), v.evidence_span.text);
  });
  test('prompt over the limit throws PromptTooLongError', () => assert.throws(() => check('x'.repeat(MAX_PROMPT_CHARS + 1)), PromptTooLongError));
  test('empty / non-string prompt is a PASS with no mentions', () => assert.equal(checkPrompt(undefined, sample).verdict, 'PASS'));
});

describe('checker: data-driven (any canon, not hard-coded)', () => {
  test('a second, unrelated canon works with the same engine', () => {
    const cc = compileCanon({
      schema: 'canon-kit/canon@1', id: 'tiny', title: 'Tiny', version: '0.0.1', fictional: true,
      entities: { characters: { nell_brask: { display_name: 'Nell Brask', pronouns: ['she', 'her'] } }, locations: { salt_flats: { display_name: 'Salt Flats' } } },
      rules: [{ id: 'nell_ring_right', type: 'side_lock', subject: 'iron ring', bearer: 'nell_brask', side: 'right', body_parts: ['hand', 'finger'], severity: 'medium', message: 'Iron ring on right hand.' }],
    });
    assert.equal(checkPrompt('Nell Brask twists the iron ring on her left finger.', cc).violations[0]!.rule, 'nell_ring_right');
    assert.equal(checkPrompt('Nell Brask twists the iron ring on her right finger.', cc).verdict, 'PASS');
  });
  test('compiled canon is frozen', () => assert.ok(Object.isFrozen(sample)));
});
