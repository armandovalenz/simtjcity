// Mode_Resolver first: nothing else (secret read, token request, substitute start) runs before it.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAbortEvidence } from './src/evidence/builder.js';
import { renderEvidenceMd } from './src/evidence/render-md.js';
import { resolveMode } from './src/mode/resolve-mode.js';

const here = dirname(fileURLToPath(import.meta.url));

function commitSha(): string {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: here, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

export default function globalSetup(): void {
  const now = new Date().toISOString();
  const resolution = resolveMode(process.env);
  const e2eRunId = `e2e-${randomUUID()}`;
  const outDir = join(here, '.output', e2eRunId);
  mkdirSync(outDir, { recursive: true });
  process.env['SIMTJ_E2E_RUN_ID'] = e2eRunId;
  process.env['SIMTJ_E2E_RUN_KIND'] = resolution.kind;

  if (resolution.kind === 'abort') {
    const e = buildAbortEvidence(
      { e2eRunId, mode: process.env['SIMTJ_E2E_MODE'] === 'cloud' ? 'cloud' : 'local-fixture', environment: process.env['SIMTJ_E2E_MODE'] === 'cloud' ? 'dev' : 'local', commitSha: commitSha(), startedAt: now, endedAt: now },
      resolution.code,
    );
    writeFileSync(join(outDir, 'evidence.json'), `${JSON.stringify(e, null, 2)}\n`);
    writeFileSync(join(outDir, 'evidence.md'), renderEvidenceMd(e));
    process.stderr.write(`${resolution.code}\n`);
    throw new Error(resolution.code);
  }
  if (resolution.kind === 'skip-cloud') {
    process.env['SIMTJ_E2E_SKIP_REASON'] = resolution.reason;
    return;
  }
  process.env['SIMTJ_E2E_STARTED_AT'] = now;
  // The Local_Stack (MinIO, DynamoDB Local, fakes) is NOT started here: see FINDINGS.md F-5.
}
