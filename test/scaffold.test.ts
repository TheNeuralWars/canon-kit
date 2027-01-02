import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkPrompt, compileCanon } from '../src/checker/index.js';
import { scaffoldPersonalWorld } from '../src/scaffold/index.js';

describe('scaffold: Personal World-Builder Compiler', () => {
  it('compiles a creator brief into a valid canon bundle, Nosana job, and MPL agent card', () => {
    const world = scaffoldPersonalWorld({
      title: 'Ashes of Glass Harbor',
      characters: [
        {
          display_name: 'Captain Lyra Vance',
          aliases: ['Lyra', 'Captain Vance'],
          pronouns: ['she', 'her'],
          eyes: 'violet',
          side_locks: [{ subject: 'compass', side: 'left', body_parts: ['hand', 'wrist', 'pocket'] }],
        },
        {
          display_name: 'Admiral Corvus',
          aliases: ['Corvus'],
          pronouns: ['he', 'him'],
          status: 'deceased',
        },
      ],
      locations: [
        { display_name: 'obsidian dock', aliases: ['the dock'] },
        { display_name: 'cloud citadel' },
      ],
      forbidden_terms: ['smartphone', 'laser rifle'],
      visual_negatives: ['HUD text', 'watermark'],
    });

    assert.equal(world.bundle.schema, 'canon-kit/canon@1');
    assert.ok(world.canon_hash.startsWith('sha256:'));
    assert.equal(world.agent_manifest.world_id, 'ashes-of-glass-harbor');
    assert.equal(world.agent_manifest.canon_hash, world.canon_hash);
    assert.ok(Array.isArray(world.nosana_job.ops));

    const compiled = compileCanon(world.bundle);

    // Clean prose passes
    const clean = checkPrompt(
      'Captain Lyra Vance stood on the obsidian dock with violet eyes, holding the compass in her left hand as she remembered Admiral Corvus.',
      compiled,
    );
    assert.equal(clean.verdict, 'PASS');

    // Wrong hand + wrong eyes + anachronism + unframed deceased character all fire deterministically
    const broken = checkPrompt(
      'Captain Lyra Vance held the compass in her right hand with blue eyes while checking her smartphone. Admiral Corvus walked onto the dock.',
      compiled,
    );
    assert.equal(broken.verdict, 'REVISE');
    assert.ok(broken.violations.length >= 3);
  });

  it('rejects incomplete briefs missing title, characters, or locations', () => {
    assert.throws(
      () => scaffoldPersonalWorld({ title: '', characters: [], locations: [] }),
      /title is required/,
    );
    assert.throws(
      () => scaffoldPersonalWorld({ title: 'Test', characters: [], locations: [{ display_name: 'Room' }] }),
      /at least one character/,
    );
  });
});
