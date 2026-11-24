export * from './types.js';
export * from './hash.js';
export * from './validate.js';
import { readFileSync } from 'node:fs';
import { assertCanon } from './validate.js';
import type { CanonBundle } from './types.js';

/** Load + validate a canon bundle from disk (≤ 2 MB). */
export function loadCanonFile(path: string): CanonBundle {
  const raw = readFileSync(path);
  if (raw.byteLength > 2 * 1024 * 1024) throw new Error(`canon file too large: ${raw.byteLength} bytes`);
  return assertCanon(JSON.parse(raw.toString('utf8')));
}
