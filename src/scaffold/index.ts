import { buildCriticJobDefinition } from '../inference/nosana.js';
import { hashCanonical, SCHEMA_ID, validateCanon, type CanonBundle, type Entity, type Rule, type Side } from '../schema/index.js';
import { SOLANA_DEVNET } from '../x402/networks.js';

/**
 * Personal World-Builder Compiler (`canon-kit/scaffold`).
 *
 * Lets any author, game master, filmmaker, or SaaS Studio user compile a structured
 * creative brief into a ready-to-run, schema-validated `canon-kit/canon@1` bundle,
 * canonical SHA-256 `canon_hash`, Nosana GPU critic job definition, and MPL Agent
 * Registry metadata card in one deterministic step.
 */

export interface CharacterBrief {
  id?: string;
  display_name: string;
  aliases?: string[];
  pronouns?: string[];
  eyes?: string;
  status?: 'active' | 'deceased';
  memory_framing?: string[];
  side_locks?: Array<{
    subject: string;
    side: Side;
    body_parts?: string[];
  }>;
  exclusive_phrases?: string[];
  allowed_locations?: string[];
  notes?: string;
}

export interface LocationBrief {
  id?: string;
  display_name: string;
  aliases?: string[];
  notes?: string;
}

export interface WorldBrief {
  id?: string;
  title: string;
  version?: string;
  license?: string;
  characters: CharacterBrief[];
  locations: LocationBrief[];
  forbidden_terms?: string[];
  visual_negatives?: string[];
  nosana_model?: string;
  service_endpoint?: string;
}

export interface ScaffoldedWorld {
  bundle: CanonBundle;
  canon_hash: string;
  nosana_job: ReturnType<typeof buildCriticJobDefinition>;
  agent_manifest: {
    schema: 'canon-kit/world-agent@1';
    world_id: string;
    title: string;
    canon_hash: string;
    network: typeof SOLANA_DEVNET;
    x402_endpoint: string;
    capabilities: string[];
  };
}

const DEFAULT_EYE_VOCAB = [
  'blue', 'green', 'brown', 'hazel', 'grey', 'gray', 'amber', 'black', 'violet', 'red', 'gold', 'silver',
];

const DEFAULT_MEMORY_FRAMING = [
  'memory', 'remembered', 'flashback', 'dream', 'portrait', 'recording', 'archive', 'echo', 'deceased', 'died', 'ghost',
];

export function slugifyEntityId(raw: string, prefix = 'ent'): string {
  const base = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const safe = /^[a-z]/.test(base) ? base : `${prefix}_${base}`;
  const trimmed = safe.slice(0, 60);
  return trimmed.length >= 2 ? trimmed : `${prefix}_01`;
}

export function scaffoldPersonalWorld(brief: WorldBrief): ScaffoldedWorld {
  if (!brief || typeof brief !== 'object' || !brief.title?.trim()) {
    throw new Error('scaffold: brief.title is required');
  }
  if (!Array.isArray(brief.characters) || brief.characters.length === 0) {
    throw new Error('scaffold: at least one character is required');
  }
  if (!Array.isArray(brief.locations) || brief.locations.length === 0) {
    throw new Error('scaffold: at least one location is required');
  }

  const worldId = brief.id?.trim() || slugifyEntityId(brief.title, 'world').replace(/_/g, '-');
  const characters: Record<string, Entity> = {};
  const locations: Record<string, Entity> = {};
  const rules: Rule[] = [];

  for (const loc of brief.locations) {
    const lid = loc.id?.trim() || slugifyEntityId(loc.display_name, 'loc');
    locations[lid] = {
      display_name: loc.display_name.trim(),
      ...(loc.aliases?.length ? { aliases: loc.aliases } : {}),
      ...(loc.notes ? { notes: loc.notes } : {}),
    };
  }

  for (const ch of brief.characters) {
    const cid = ch.id?.trim() || slugifyEntityId(ch.display_name, 'char');
    const eyeColor = ch.eyes?.trim().toLowerCase();
    characters[cid] = {
      display_name: ch.display_name.trim(),
      ...(ch.aliases?.length ? { aliases: ch.aliases } : {}),
      ...(ch.pronouns?.length ? { pronouns: ch.pronouns } : {}),
      ...(eyeColor ? { attributes: { eyes: eyeColor } } : {}),
      ...(ch.status ? { status: ch.status } : {}),
      ...(ch.notes ? { notes: ch.notes } : {}),
    };

    if (eyeColor) {
      const vocab = Array.from(new Set([...DEFAULT_EYE_VOCAB, eyeColor]));
      rules.push({
        id: `${cid}_eyes`,
        type: 'attribute_lock',
        entity: cid,
        noun: 'eyes',
        allowed: eyeColor === 'grey' || eyeColor === 'gray' ? ['grey', 'gray'] : [eyeColor],
        vocabulary: vocab,
        severity: 'medium',
        message: `${ch.display_name.trim()} has ${eyeColor} eyes (canon lock).`,
        fix: `keep ${ch.display_name.trim()}'s eyes ${eyeColor}`,
      });
    }

    if (ch.status === 'deceased') {
      rules.push({
        id: `${cid}_deceased_framing`,
        type: 'status_lock',
        entity: cid,
        framing: ch.memory_framing?.length ? ch.memory_framing : DEFAULT_MEMORY_FRAMING,
        severity: 'high',
        message: `${ch.display_name.trim()} is deceased and may only appear in memory or archive framing.`,
        fix: `frame ${ch.display_name.trim()} explicitly as a memory, recording, or flashback`,
      });
    }

    for (const [idx, sl] of (ch.side_locks ?? []).entries()) {
      const subjSlug = slugifyEntityId(sl.subject, 'mark');
      rules.push({
        id: `${cid}_${subjSlug}_${sl.side}_${idx + 1}`,
        type: 'side_lock',
        subject: sl.subject.trim(),
        bearer: cid,
        side: sl.side,
        body_parts: sl.body_parts?.length ? sl.body_parts : ['hand', 'wrist', 'arm', 'ear', 'cheek', 'shoulder'],
        severity: 'high',
        message: `${ch.display_name.trim()}'s ${sl.subject.trim()} is locked to the ${sl.side.toUpperCase()} side.`,
        fix: `move ${sl.subject.trim()} to the ${sl.side.toUpperCase()} side`,
      });
    }

    if (ch.exclusive_phrases?.length) {
      rules.push({
        id: `${cid}_signature_trait`,
        type: 'exclusive_trait',
        owner: cid,
        phrases: ch.exclusive_phrases,
        severity: 'medium',
        message: `Signature phrase/trait belongs exclusively to ${ch.display_name.trim()}.`,
      });
    }

    if (ch.allowed_locations?.length) {
      rules.push({
        id: `${cid}_location_lock`,
        type: 'location_lock',
        entity: cid,
        allowed_locations: ch.allowed_locations,
        severity: 'medium',
        message: `${ch.display_name.trim()} is restricted to allowed canonical locations.`,
      });
    }
  }

  if (brief.forbidden_terms?.length) {
    rules.push({
      id: 'world_forbidden_anachronisms',
      type: 'forbidden_term',
      terms: brief.forbidden_terms,
      severity: 'high',
      message: 'Forbidden anachronism or world-breaking term detected.',
      fix: 'replace with period-accurate in-world terminology',
    });
  }

  if (brief.visual_negatives?.length) {
    rules.push({
      id: 'world_visual_negatives',
      type: 'forbidden_term',
      terms: brief.visual_negatives,
      severity: 'medium',
      message: 'Visual canon negative detected (forbidden on-screen artifact).',
      fix: 'remove forbidden visual overlay or signage',
    });
  }

  const bundle: CanonBundle = {
    schema: SCHEMA_ID,
    id: worldId,
    title: brief.title.trim(),
    version: brief.version?.trim() || '1.0.0',
    fictional: true,
    license: brief.license?.trim() || 'CC0-1.0',
    tags: { character_prefix: '@', location_prefix: '#' },
    entities: { characters, locations },
    rules,
  };

  const validation = validateCanon(bundle);
  if (!validation.ok) {
    throw new Error(`scaffold: compiled bundle failed validation: ${validation.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  }

  const canonHash = hashCanonical(bundle);
  const nosanaJob = buildCriticJobDefinition({ model: brief.nosana_model });
  const endpoint = brief.service_endpoint?.trim() || `https://studio.goalworld.fun/worlds/${worldId}/v1/canon/check`;

  return {
    bundle,
    canon_hash: canonHash,
    nosana_job: nosanaJob,
    agent_manifest: {
      schema: 'canon-kit/world-agent@1',
      world_id: worldId,
      title: bundle.title,
      canon_hash: canonHash,
      network: SOLANA_DEVNET,
      x402_endpoint: endpoint,
      capabilities: [
        'deterministic-continuity-check',
        'merkle-provenance-receipts',
        'nosana-gpu-critic',
        'x402-v2-paywall',
      ],
    },
  };
}
