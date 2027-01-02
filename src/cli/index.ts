#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { compileCanon } from '../checker/compile.js';
import { checkPrompt } from '../checker/engine.js';
import { buildCriticJobDefinition } from '../inference/nosana.js';
import { registryProgramStatus } from '../registry/index.js';
import { hashCanonical, validateCanon } from '../schema/index.js';
import { DEFAULT_CANON } from '../server/config.js';
import { scaffoldPersonalWorld } from '../scaffold/index.js';

const USAGE = `canon-kit <command>

  validate [canon.json]            validate a canon bundle (schema + cross-refs)
  hash [canon.json]                print the canonical sha256 of a bundle
  check [--canon file] "<prompt>"  run the deterministic checker, print JSON report
  nosana-job [model]               print the critic job definition (never posts it)
  registry-status [rpcUrl]         read-only MPL Agent Registry program check (devnet)
  scaffold <brief.json>            compile a creator brief into canon@1 + Nosana job + agent card
`;

function readCanon(path?: string) {
  return JSON.parse(readFileSync(path ?? DEFAULT_CANON, 'utf8'));
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case 'validate': {
      const r = validateCanon(readCanon(rest[0]));
      console.log(JSON.stringify(r.ok ? { ok: true, warnings: r.warnings } : r, null, 2));
      return r.ok ? 0 : 1;
    }
    case 'hash':
      console.log(hashCanonical(readCanon(rest[0])));
      return 0;
    case 'check': {
      let file: string | undefined;
      const i = rest.indexOf('--canon');
      if (i >= 0) {
        file = rest[i + 1];
        rest.splice(i, 2);
      }
      const prompt = rest.join(' ');
      if (!prompt) {
        console.error(USAGE);
        return 2;
      }
      const report = checkPrompt(prompt, compileCanon(readCanon(file)));
      console.log(JSON.stringify(report, null, 2));
      return report.verdict === 'PASS' ? 0 : 3;
    }
    case 'nosana-job':
      console.log(JSON.stringify(buildCriticJobDefinition({ model: rest[0] }), null, 2));
      return 0;
    case 'registry-status':
      console.log(JSON.stringify(await registryProgramStatus(rest[0]), null, 2));
      return 0;
    case 'scaffold': {
      if (!rest[0]) { console.error(USAGE); return 2; }
      const brief = JSON.parse(readFileSync(rest[0], 'utf8'));
      console.log(JSON.stringify(scaffoldPersonalWorld(brief), null, 2));
      return 0;
    }
    default:
      console.error(USAGE);
      return cmd ? 2 : 0;
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => {
    console.error('error:', (e as Error).message);
    process.exit(1);
  },
);
