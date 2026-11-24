/**
 * canon-kit canon schema v1 (`canon-kit/canon@1`).
 *
 * A canon bundle is plain JSON: entities (characters, locations, items) plus
 * declarative continuity rules. The checker interprets the rules; it never
 * executes code from the bundle. Regex is opt-in, length-capped and screened
 * for catastrophic-backtracking shapes at load time.
 */
export const SCHEMA_ID = 'canon-kit/canon@1' as const;

export type Severity = 'high' | 'medium' | 'low';
export type Side = 'left' | 'right';
export type EntityKind = 'characters' | 'locations' | 'items';

export interface Entity {
  display_name: string;
  aliases?: string[];
  /** Pronouns used for single-antecedent pronoun carry-over (e.g. ["she","her"]). */
  pronouns?: string[];
  /** Free-form locked attributes, e.g. { eyes: "grey" }. Rules reference these. */
  attributes?: Record<string, string>;
  /** "active" (default) or "deceased". Used by status_lock. */
  status?: 'active' | 'deceased';
  notes?: string;
}

interface RuleBase {
  id: string;
  severity: Severity;
  message: string;
  fix?: string;
}

/** An item/mark may only ever appear on one side of the body. */
export interface SideLockRule extends RuleBase {
  type: 'side_lock';
  /** Entity key (any kind) or literal phrases naming the subject. */
  subject: string;
  /** Character the mark belongs to. If set, pronoun carry-over applies. */
  bearer?: string;
  side: Side;
  body_parts: string[];
}

/** An entity's attribute must take one of the allowed values. */
export interface AttributeLockRule extends RuleBase {
  type: 'attribute_lock';
  entity: string;
  /** Noun that carries the attribute in prose, e.g. "eyes", "hair". */
  noun: string;
  allowed: string[];
  /** Values the checker recognises in prose for this noun. */
  vocabulary: string[];
}

/** A signature trait belongs to one owner only. */
export interface ExclusiveTraitRule extends RuleBase {
  type: 'exclusive_trait';
  owner: string;
  phrases: string[];
}

/** Terms that must never appear (anachronisms, banned visual language…). */
export interface ForbiddenTermRule extends RuleBase {
  type: 'forbidden_term';
  terms?: string[];
  /** Opt-in regex sources (case-insensitive). Screened at load time. */
  patterns?: string[];
  /** If any of these appear in the same clause, the hit is excused. */
  unless?: string[];
}

/** An entity may only appear in the listed locations. */
export interface LocationLockRule extends RuleBase {
  type: 'location_lock';
  entity: string;
  allowed_locations: string[];
}

/** A deceased entity may not act in the present unless framed as memory. */
export interface StatusLockRule extends RuleBase {
  type: 'status_lock';
  entity: string;
  /** Phrases that excuse the appearance (flashback, memory, portrait…). */
  framing: string[];
}

export type Rule =
  | SideLockRule
  | AttributeLockRule
  | ExclusiveTraitRule
  | ForbiddenTermRule
  | LocationLockRule
  | StatusLockRule;

export type RuleType = Rule['type'];

export interface CanonBundle {
  schema: typeof SCHEMA_ID;
  id: string;
  title: string;
  version: string;
  /** Must be true for sample canons shipped with canon-kit. */
  fictional?: boolean;
  license?: string;
  entities: {
    characters: Record<string, Entity>;
    locations: Record<string, Entity>;
    items?: Record<string, Entity>;
  };
  rules: Rule[];
  tags?: { character_prefix?: string; location_prefix?: string };
}

export interface SchemaIssue {
  path: string;
  message: string;
}
