import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileCanon } from '../src/checker/compile.js';

export const SAMPLE_PATH = fileURLToPath(new URL('../examples/lantern-accord/canon.json', import.meta.url));
export const sampleJson = () => JSON.parse(readFileSync(SAMPLE_PATH, 'utf8'));
export const sample = compileCanon(sampleJson());
export const rulesOf = (r: { violations: Array<{ rule: string }> }) => r.violations.map((v) => v.rule);
