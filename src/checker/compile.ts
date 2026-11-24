import type { CanonBundle, Entity, EntityKind, Rule } from '../schema/types.js';
import { entityNames } from '../schema/validate.js';
import { hashCanonical } from '../schema/hash.js';
import { assertCanon } from '../schema/validate.js';
import { phraseRegex } from './text.js';

export interface NameMatcher {
  key: string;
  kind: EntityKind;
  name: string;
  re: RegExp;
}

/** A canon bundle pre-processed for fast, repeatable checks. Immutable after creation. */
export interface CompiledCanon {
  canon: CanonBundle;
  hash: string;
  entities: Map<string, { kind: EntityKind; entity: Entity }>;
  /** Longest names first, so "the harbor pilot" wins over "the harbor". */
  matchers: NameMatcher[];
  /** tag token (normalised) → entity key */
  tagIndex: Map<string, string>;
  rules: Rule[];
  charPrefix: string;
  locPrefix: string;
}

const normTag = (s: string) => s.toLowerCase().replace(/[\s-]+/g, '_');

export function compileCanon(input: unknown): CompiledCanon {
  const canon = assertCanon(input);
  const entities = new Map<string, { kind: EntityKind; entity: Entity }>();
  const matchers: NameMatcher[] = [];
  const tagIndex = new Map<string, string>();
  for (const kind of ['characters', 'locations', 'items'] as const) {
    for (const [key, entity] of Object.entries(canon.entities[kind] ?? {})) {
      entities.set(key, { kind, entity });
      tagIndex.set(normTag(key), key);
      for (const name of entityNames(key, entity)) {
        matchers.push({ key, kind, name, re: phraseRegex(name) });
        tagIndex.set(normTag(name), key);
      }
    }
  }
  matchers.sort((a, b) => b.name.length - a.name.length || a.name.localeCompare(b.name));
  return Object.freeze({
    canon,
    hash: hashCanonical(canon),
    entities,
    matchers,
    tagIndex,
    rules: canon.rules,
    charPrefix: canon.tags?.character_prefix ?? '@',
    locPrefix: canon.tags?.location_prefix ?? '#',
  });
}
