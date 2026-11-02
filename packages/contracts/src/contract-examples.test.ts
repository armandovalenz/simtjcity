// docs/CONTRACT_EXAMPLES.md block-to-fixture test (task 17.2; Requirements 17.7,
// 19.8; design "Documentation updates -> docs/CONTRACT_EXAMPLES.md"). Every JSON
// block in the doc must equal its committed `valid/<contract>/1.0.0/example-*.json`
// fixture after JCS canonicalization, and must parse against its Contract. This
// keeps the documented shapes honest: a block can never drift from the schema the
// fixture runner validates in both languages.

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from './canonical-json.js';
import { CONTRACT_FIXTURES_DIR } from './fixtures-path.js';
import { parseContract } from './validate.js';
import type { ContractName } from './registry.js';

const REPO_ROOT = resolve(CONTRACT_FIXTURES_DIR, '..', '..', '..');
const DOC_PATH = join(REPO_ROOT, 'docs', 'CONTRACT_EXAMPLES.md');
const VALID_DIR = join(CONTRACT_FIXTURES_DIR, 'valid');

/** A documented example: its Markdown heading, Contract and example fixture. */
interface Example {
  readonly heading: string;
  readonly contract: ContractName;
  readonly fixture: string;
}

// The order matches the sections of the doc; each heading owns exactly one JSON
// block. `fixture` is relative to `valid/`.
const EXAMPLES: readonly Example[] = [
  { heading: 'Project', contract: 'Project', fixture: 'project/1.0.0/example-project.json' },
  { heading: 'Study area', contract: 'StudyArea', fixture: 'study-area/1.0.0/example-study-area.json' },
  {
    heading: 'Scenario version (immutable)',
    contract: 'ScenarioVersion',
    fixture: 'scenario-version/1.0.0/example-scenario-version.json',
  },
  { heading: 'Patch set', contract: 'PatchSet', fixture: 'patch-set/1.0.0/example-patch-set.json' },
  { heading: 'Run', contract: 'Run', fixture: 'run/1.0.0/example-run.json' },
  {
    heading: 'MQTT progress event',
    contract: 'RunEvent',
    fixture: 'run-event/1.0.0/example-run-event.json',
  },
  {
    heading: 'Result manifest',
    contract: 'ResultManifest',
    fixture: 'result-manifest/1.0.0/example-result-manifest.json',
  },
  {
    heading: 'AI planning proposal',
    contract: 'PlanningProposal',
    fixture: 'planning-proposal/1.0.0/example-planning-proposal.json',
  },
  {
    heading: 'AI evaluation report',
    contract: 'EvaluationReport',
    fixture: 'evaluation-report/1.0.0/example-evaluation-report.json',
  },
  {
    heading: 'Comparison result',
    contract: 'ComparisonResult',
    fixture: 'comparison-result/1.0.0/example-comparison-result.json',
  },
];

/** The first fenced ```json block under a `## <heading>` section of the doc. */
function jsonBlockUnder(doc: string, heading: string): string {
  const headingIndex = doc.indexOf(`\n## ${heading}\n`);
  expect(headingIndex, `heading "## ${heading}" not found`).toBeGreaterThanOrEqual(0);
  const after = doc.slice(headingIndex + heading.length + 4);
  const open = after.indexOf('```json\n');
  expect(open, `no json block under "## ${heading}"`).toBeGreaterThanOrEqual(0);
  const body = after.slice(open + '```json\n'.length);
  const close = body.indexOf('\n```');
  expect(close, `unterminated json block under "## ${heading}"`).toBeGreaterThanOrEqual(0);
  return body.slice(0, close);
}

const doc = readFileSync(DOC_PATH, 'utf8');

describe('docs/CONTRACT_EXAMPLES.md blocks equal their fixtures (17.7, 19.8)', () => {
  it('has exactly as many json blocks as documented examples', () => {
    const blockCount = (doc.match(/```json/g) ?? []).length;
    expect(blockCount).toBe(EXAMPLES.length);
  });

  it.each(EXAMPLES)('$heading equals $fixture after canonicalization', ({ heading, contract, fixture }) => {
    const block = jsonBlockUnder(doc, heading);
    const blockValue: unknown = JSON.parse(block);
    const fixtureValue: unknown = JSON.parse(readFileSync(join(VALID_DIR, fixture), 'utf8'));

    expect(canonicalJson(blockValue)).toBe(canonicalJson(fixtureValue));

    const result = parseContract(contract, blockValue);
    expect(result.ok ? [] : result.issues.fieldErrors).toEqual([]);
    expect(result.ok).toBe(true);
  });
});
