// Writes the Evidence_Report in try/finally from the reporter's test records.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildEvidence } from './src/evidence/builder.js';
import { computeGateVerdict, type TestStatus } from './src/evidence/gate.js';
import type { Evidence } from './src/evidence/model.js';
import { renderEvidenceMd } from './src/evidence/render-md.js';
import { sanitizeEvidence } from './src/evidence/sanitize.js';

const here = dirname(fileURLToPath(import.meta.url));

export default function globalTeardown(): void {
  const e2eRunId = process.env['SIMTJ_E2E_RUN_ID'];
  if (e2eRunId === undefined || process.env['SIMTJ_E2E_RUN_KIND'] === 'abort') return;
  const outDir = join(here, '.output', e2eRunId);
  const recordsPath = join(here, '.output', 'test-records.json');
  const tests: Evidence['tests'] = existsSync(recordsPath) ? (JSON.parse(readFileSync(recordsPath, 'utf8')) as Evidence['tests']) : [];
  const mode = process.env['SIMTJ_E2E_MODE'] === 'cloud' ? 'cloud' : 'local-fixture';
  const sliceTests = new Map<string, TestStatus>(tests.filter((t) => t.project === 'slice').map((t) => [t.testId, t.status]));
  const gate = computeGateVerdict({ mode, abortCode: null, sliceTests });
  let sha = 'unknown';
  try {
    sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: here, encoding: 'utf8' }).trim();
  } catch {
    // not a git checkout
  }
  const report = buildEvidence({ e2eRunId, mode, environment: mode === 'cloud' ? 'dev' : 'local', commitSha: sha, startedAt: process.env['SIMTJ_E2E_STARTED_AT'] ?? new Date().toISOString(), endedAt: new Date().toISOString(), gate, tests });
  const { evidence } = sanitizeEvidence(report, mode);
  writeFileSync(join(outDir, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
  writeFileSync(join(outDir, 'evidence.md'), renderEvidenceMd(evidence));
}
