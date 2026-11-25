// `test/workflows.test.ts` — the GitHub Actions workflow audit, task 24.3.
//
// The CI and deploy pipelines are the enforcement surface for Requirement 6
// (the PR gate) and Requirements 15–16 (human-gated, OIDC-only deploy). A
// weakened workflow silently removes a gate, so this suite parses EVERY file in
// `.github/workflows/` and asserts the structural promises the design makes:
//
//   CI (ci.yml), Req 6.1–6.12:
//     - runs ONLY on workflow_dispatch (manual-only by owner decision);
//     - workflow permissions are read-only and CI requests NO id-token anywhere
//       (CI never assumes an AWS role — deploy does);
//     - concurrency cancels superseded runs;
//     - the `checks` job runs on ubuntu-latest with a bounded timeout;
//     - every gate step from 6.3–6.7 is present and individually named, so a
//       failure names itself.
//
//   deploy (deploy.yml), Req 15.2 / 15.3 / 15.7 / 16.5:
//     - runs ONLY on workflow_dispatch, with the environment choice input
//       offering exactly dev and demo;
//     - the plan job runs in the "<env>-plan" environment and the deploy job in
//       the "<env>" environment, and deploy `needs: plan`;
//     - both role-assuming jobs request id-token: write and assume the matching
//       SimTJ-Shared-Diff / SimTJ-Shared-Deploy-<env> role;
//     - the deploy job runs deploy-gates.sh and `cdk diff` BEFORE `cdk deploy`;
//     - no static AWS access-key secret is referenced.
//
//   Generic, over every workflow file:
//     - every `uses:` is pinned to a full 40-hex commit SHA (owner/repo@<sha>),
//       never a tag or branch (Req 6.10);
//     - no workflow uses the `pull_request_target` trigger.
//
// No YAML dependency is available to the infrastructure workspace and this task
// may not touch package manifests, so the structural assertions run against a
// small, strictly-typed indentation parser defined in this file that covers the
// YAML subset these workflows use (block maps, block and flow sequences, scalars,
// `|` block scalars). The pinning, trigger and secret-scan checks run against the
// raw file text with targeted regexes, which is the right tool for a lexical rule.
//
// _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12, 15.2, 15.3, 15.7, 16.5_

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

// ---------------------------------------------------------------------------
// Minimal, strictly-typed YAML subset parser.
//
// GitHub Actions workflows are ordinary YAML, but the subset they use is small:
// block mappings, block sequences (including the `- name: x` inline-map item),
// flow sequences (`[main]`), plain / single- / double-quoted scalars, comments,
// and `|` / `>` block scalars. This parser handles exactly that subset and is
// enough for every structural assertion below. A `|` block scalar's body is kept
// verbatim as a single string — the suite only ever needs to substring-match a
// run command, never to re-parse it.
// ---------------------------------------------------------------------------

type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue };

interface Line {
  indent: number;
  content: string;
}

/** Strip a trailing, unquoted `#` comment and trailing whitespace from a line. */
function stripComment(raw: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble) {
      // A `#` only starts a comment when preceded by whitespace or at col 0.
      const prev = raw[i - 1];
      if (i === 0 || prev === ' ' || prev === '\t') return raw.slice(0, i).trimEnd();
    }
  }
  return raw.trimEnd();
}

/** Split source into non-blank, non-comment logical lines with their indent. */
function toLines(source: string): Line[] {
  const out: Line[] = [];
  for (const rawLine of source.split('\n')) {
    const stripped = stripComment(rawLine);
    if (stripped.trim().length === 0) continue;
    const indent = stripped.length - stripped.trimStart().length;
    out.push({ indent, content: stripped.trimStart() });
  }
  return out;
}

/** Unwrap a single scalar token into its JS value. */
function parseScalar(token: string): YamlValue {
  const text = token.trim();
  if (text.length === 0) return null;
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    return text.slice(1, -1);
  }
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text === 'null' || text === '~') return null;
  if (/^-?\d+$/.test(text)) return Number(text);
  return text;
}

/** Parse an inline flow sequence such as `[main]` or `[a, b]`. */
function parseFlowSequence(token: string): YamlValue[] {
  const inner = token.slice(1, -1).trim();
  if (inner.length === 0) return [];
  return inner.split(',').map((part) => parseScalar(part));
}

/** Parse an inline value that follows a `key:` or a `-` dash. */
function parseInlineValue(token: string): YamlValue {
  const text = token.trim();
  if (text.startsWith('[') && text.endsWith(']')) return parseFlowSequence(text);
  if (text.startsWith('{') && text.endsWith('}')) {
    // Flow mappings do not appear in these workflows; keep as a scalar string.
    return text;
  }
  return parseScalar(text);
}

interface Cursor {
  index: number;
}

/** Parse a block (map or sequence) whose items sit at `>= minIndent`. */
function parseBlock(lines: Line[], cursor: Cursor, minIndent: number): YamlValue {
  const first = lines[cursor.index];
  if (first === undefined) return null;
  return first.content.startsWith('- ') || first.content === '-'
    ? parseSequence(lines, cursor, minIndent)
    : parseMapping(lines, cursor, minIndent);
}

function parseSequence(lines: Line[], cursor: Cursor, minIndent: number): YamlValue[] {
  const items: YamlValue[] = [];
  while (cursor.index < lines.length) {
    const line = lines[cursor.index];
    if (line === undefined || line.indent < minIndent || !line.content.startsWith('-')) break;
    if (line.indent > minIndent) break;

    const rest = line.content === '-' ? '' : line.content.slice(1).trimStart();
    if (rest.length === 0) {
      // `-` on its own line: the item is the nested block that follows.
      cursor.index += 1;
      items.push(parseBlock(lines, cursor, minIndent + 1));
      continue;
    }

    const colon = findMapColon(rest);
    if (colon === -1) {
      // A plain scalar sequence item, e.g. `- dev`.
      items.push(parseInlineValue(rest));
      cursor.index += 1;
      continue;
    }

    // An inline-map sequence item, e.g. `- name: Checkout`. The dash plus the
    // leading key width form the indent of the rest of this item's mapping.
    const itemIndent = line.indent + (line.content.length - rest.length);
    const map: Record<string, YamlValue> = {};
    absorbMapEntry(lines, cursor, rest, map, itemIndent);
    while (cursor.index < lines.length) {
      const cont = lines[cursor.index];
      if (cont === undefined || cont.indent !== itemIndent || cont.content.startsWith('-')) break;
      const entryColon = findMapColon(cont.content);
      if (entryColon === -1) break;
      absorbMapEntry(lines, cursor, cont.content, map, itemIndent);
    }
    items.push(map);
  }
  return items;
}

function parseMapping(lines: Line[], cursor: Cursor, minIndent: number): YamlValue {
  const map: Record<string, YamlValue> = {};
  while (cursor.index < lines.length) {
    const line = lines[cursor.index];
    if (line === undefined || line.indent < minIndent) break;
    if (line.indent > minIndent) break;
    if (line.content.startsWith('- ') || line.content === '-') break;
    const colon = findMapColon(line.content);
    if (colon === -1) break;
    absorbMapEntry(lines, cursor, line.content, map, minIndent);
  }
  return map;
}

/**
 * Consume the logical line at the cursor as a `key: value` entry into `map`,
 * descending into a nested block or a block scalar when the value is empty.
 */
function absorbMapEntry(
  lines: Line[],
  cursor: Cursor,
  content: string,
  map: Record<string, YamlValue>,
  ownIndent: number,
): void {
  const colon = findMapColon(content);
  const key = content.slice(0, colon).trim();
  const valueToken = content.slice(colon + 1).trim();

  if (
    valueToken === '|' ||
    valueToken === '>' ||
    valueToken.startsWith('|') ||
    valueToken.startsWith('>')
  ) {
    cursor.index += 1;
    map[key] = readBlockScalar(lines, cursor, ownIndent);
    return;
  }

  if (valueToken.length > 0) {
    map[key] = parseInlineValue(valueToken);
    cursor.index += 1;
    return;
  }

  // Empty value: the child block (map or sequence) is whatever follows at a
  // deeper indent. A block sequence may sit at the SAME indent as its key.
  cursor.index += 1;
  const next = lines[cursor.index];
  if (next === undefined || next.indent < ownIndent) {
    map[key] = null;
    return;
  }
  if (next.indent === ownIndent) {
    if (next.content.startsWith('- ') || next.content === '-') {
      map[key] = parseSequence(lines, cursor, ownIndent);
    } else {
      map[key] = null;
    }
    return;
  }
  map[key] = parseBlock(lines, cursor, next.indent);
}

/** Collapse a `|` / `>` block scalar body (indented deeper than `parentIndent`). */
function readBlockScalar(lines: Line[], cursor: Cursor, parentIndent: number): string {
  const body: string[] = [];
  while (cursor.index < lines.length) {
    const line = lines[cursor.index];
    if (line === undefined || line.indent <= parentIndent) break;
    body.push(line.content);
    cursor.index += 1;
  }
  return body.join('\n');
}

/**
 * Index of the `:` that separates a mapping key from its value, or -1 when the
 * line is not a mapping entry. The separator is a colon followed by a space or
 * end-of-line, outside any quotes — this skips the `:` inside `${{ a || b }}`
 * expressions and inside quoted scalars.
 */
function findMapColon(content: string): number {
  let inSingle = false;
  let inDouble = false;
  let braceDepth = 0;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '{') braceDepth += 1;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (ch === ':' && braceDepth === 0) {
        const next = content[i + 1];
        if (next === undefined || next === ' ') return i;
      }
    }
  }
  return -1;
}

function parseYaml(source: string): YamlValue {
  const lines = toLines(source);
  const cursor: Cursor = { index: 0 };
  return parseBlock(lines, cursor, 0);
}

// ---------------------------------------------------------------------------
// Typed accessors over the parsed tree. The parser returns a permissive union;
// these helpers narrow it without `any`, failing the test loudly on a shape the
// workflow was expected to have.
// ---------------------------------------------------------------------------

function isRecord(value: YamlValue | undefined): value is Record<string, YamlValue> {
  return (
    value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value)
  );
}

function asRecord(value: YamlValue | undefined, label: string): Record<string, YamlValue> {
  if (value === undefined || !isRecord(value)) throw new Error(`expected a mapping at ${label}`);
  return value;
}

function asArray(value: YamlValue | undefined, label: string): YamlValue[] {
  if (!Array.isArray(value)) throw new Error(`expected a sequence at ${label}`);
  return value;
}

/** A step's `name`, or undefined when the step has none. */
function stepName(step: YamlValue): string | undefined {
  if (!isRecord(step)) return undefined;
  const name = step['name'];
  return typeof name === 'string' ? name : undefined;
}

/** A step's `run` command text, or '' when the step is a `uses:` action. */
function stepRun(step: YamlValue): string {
  if (!isRecord(step)) return '';
  const run = step['run'];
  return typeof run === 'string' ? run : '';
}

/** A JSON rendering of a step's `with:` block, or '' when the step has none. */
function stepWithText(step: YamlValue): string {
  if (!isRecord(step)) return '';
  const withBlock = step['with'];
  return withBlock === undefined ? '' : JSON.stringify(withBlock);
}

// The OIDC step needs a full role ARN; a guard step must reject a missing or
// malformed AWS_ACCOUNT_ID variable before it.
function expectAccountGuardBeforeOidc(steps: YamlValue[]): void {
  const guardIdx = steps.findIndex(
    (s) =>
      isRecord(s) &&
      JSON.stringify(s).includes('vars.AWS_ACCOUNT_ID') &&
      stepRun(s).includes('[0-9]{12}'),
  );
  const oidcIdx = steps.findIndex((s) => stepWithText(s).includes('role-to-assume'));
  expect(guardIdx).toBeGreaterThanOrEqual(0);
  expect(oidcIdx).toBeGreaterThan(guardIdx);
}

// ---------------------------------------------------------------------------
// Load every workflow file once.
// ---------------------------------------------------------------------------

const WORKFLOWS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  '.github',
  'workflows',
);

interface Workflow {
  file: string;
  text: string;
  doc: Record<string, YamlValue>;
}

function loadWorkflows(): Workflow[] {
  const entries = readdirSync(WORKFLOWS_DIR, { withFileTypes: true })
    .filter((e) => e.isFile() && (e.name.endsWith('.yml') || e.name.endsWith('.yaml')))
    .map((e) => e.name)
    .sort();
  return entries.map((name) => {
    const text = readFileSync(join(WORKFLOWS_DIR, name), 'utf8');
    return { file: name, text, doc: asRecord(parseYaml(text), name) };
  });
}

const WORKFLOWS = loadWorkflows();

function workflow(name: string): Workflow {
  const found = WORKFLOWS.find((w) => w.file === name);
  if (found === undefined) throw new Error(`workflow ${name} not found under .github/workflows`);
  return found;
}

/** Every `uses:` reference across a raw workflow file. */
function usesReferences(text: string): string[] {
  const out: string[] = [];
  const re = /^\s*(?:-\s*)?uses:\s*(\S+)/gm;
  let match: RegExpExecArray | null = re.exec(text);
  while (match !== null) {
    const ref = match[1];
    if (ref !== undefined) out.push(ref);
    match = re.exec(text);
  }
  return out;
}

// ===========================================================================
// Generic rules — every workflow file.
// ===========================================================================

describe('Feature: infrastructure-security — every workflow file', () => {
  it('finds at least the CI and deploy workflows', () => {
    const names = WORKFLOWS.map((w) => w.file);
    expect(names).toContain('ci.yml');
    expect(names).toContain('deploy.yml');
  });

  it.each(WORKFLOWS.map((w) => w.file))(
    'pins every `uses:` in %s to a full 40-hex commit SHA (Req 6.10)',
    (file) => {
      const wf = workflow(file);
      const refs = usesReferences(wf.text);
      // Every workflow in this repo runs at least one action.
      expect(refs.length).toBeGreaterThan(0);
      const pin = /^[\w.-]+\/[\w.-]+(?:\/[\w.-]+)*@[0-9a-f]{40}$/;
      const unpinned = refs.filter((ref) => !pin.test(ref));
      expect(unpinned).toEqual([]);
    },
  );

  it.each(['ci.yml', 'deploy.yml', 'e2e-cloud.yml', 'e2e-local.yml', 'e2e-trace.yml'])(
    'runs ONLY on workflow_dispatch in %s (manual-only by owner decision)',
    (file) => {
      const wf = workflow(file);
      expect(Object.keys(asRecord(wf.doc['on'], 'on'))).toEqual(['workflow_dispatch']);
      expect(wf.text).not.toMatch(/^ {2}(push|pull_request|schedule):/m);
    },
  );
  it.each(WORKFLOWS.map((w) => w.file))(
    'never uses the pull_request_target trigger in %s (Req 6.11)',
    (file) => {
      const wf = workflow(file);
      expect(wf.text).not.toMatch(/pull_request_target/);
      const on = wf.doc['on'];
      if (isRecord(on)) expect(Object.keys(on)).not.toContain('pull_request_target');
    },
  );
});

describe('Feature: infrastructure-security — local e2e (e2e-local.yml)', () => {
  const e2e = workflow('e2e-local.yml');
  const jobs = asRecord(e2e.doc['jobs'], 'jobs');
  const steps = asArray(asRecord(jobs['e2e-local'], 'e2e-local')['steps'], 'jobs.e2e-local.steps');
  const names = steps.map(stepName);

  it('is manual-only', () => {
    expect(Object.keys(asRecord(e2e.doc['on'], 'on'))).toEqual(['workflow_dispatch']);
  });
  it('runs the default-demand suite after the Local_Fixture_Mode suite', () => {
    const base = names.indexOf('E2E (Local_Fixture_Mode)');
    const dd = names.indexOf('E2E default-demand path (Local_Fixture_Mode)');
    expect(base).toBeGreaterThan(-1);
    expect(dd).toBe(base + 1);
    expect(stepRun(steps[dd] ?? null).trim()).toBe('pnpm --filter @simtj/e2e test:default-demand');
  });
  it('syncs Python and installs Chromium before the default-demand suite', () => {
    const dd = names.indexOf('E2E default-demand path (Local_Fixture_Mode)');
    const sync = steps.findIndex(
      (s) => stepRun(s).includes('uv sync') && stepRun(s).includes('--locked'),
    );
    const chromium = steps.findIndex((s) => stepRun(s).includes('playwright install'));
    expect(sync).toBeGreaterThan(-1);
    expect(sync).toBeLessThan(dd);
    expect(chromium).toBeGreaterThan(-1);
    expect(chromium).toBeLessThan(dd);
  });
  it('uploads e2e output even on failure', () => {
    const upload = steps.find(
      (s) =>
        isRecord(s) &&
        typeof s['uses'] === 'string' &&
        s['uses'].startsWith('actions/upload-artifact@'),
    );
    expect(upload).toBeDefined();
    expect(upload !== undefined && isRecord(upload) ? upload['if'] : undefined).toBe('always()');
  });
  it('has no AWS credential or id-token configuration', () => {
    expect(e2e.text).not.toMatch(/id-token|role-to-assume|AWS_ACCESS_KEY/);
  });
});

// ===========================================================================
// CI pipeline — ci.yml.
// ===========================================================================

describe('Feature: infrastructure-security — CI pipeline (ci.yml)', () => {
  const ci = workflow('ci.yml');

  it('is named and runs ONLY on workflow_dispatch (Req 6.1, manual-only)', () => {
    expect(ci.doc['name']).toBe('CI');
    const on = asRecord(ci.doc['on'], 'on');
    expect(Object.keys(on)).toEqual(['workflow_dispatch']);
  });

  it('declares read-only workflow permissions and requests NO id-token (Req 6.9)', () => {
    const permissions = asRecord(ci.doc['permissions'], 'permissions');
    expect(permissions['contents']).toBe('read');
    // CI never assumes an AWS role: no id-token permission at the workflow level
    // nor on any job. A lexical scan over the whole file catches both.
    expect(ci.text).not.toMatch(/id-token/);
    const jobs = asRecord(ci.doc['jobs'], 'jobs');
    for (const [jobId, job] of Object.entries(jobs)) {
      if (!isRecord(job)) continue;
      const jobPerms = job['permissions'];
      if (isRecord(jobPerms)) {
        expect(Object.keys(jobPerms), `job ${jobId} permissions`).not.toContain('id-token');
      }
    }
  });

  it('cancels superseded runs via concurrency (Req 6.12)', () => {
    const concurrency = asRecord(ci.doc['concurrency'], 'concurrency');
    expect(typeof concurrency['group']).toBe('string');
    expect((concurrency['group'] as string).length).toBeGreaterThan(0);
    expect(concurrency['cancel-in-progress']).toBe(true);
  });

  it('runs the `checks` gate on ubuntu-latest with a bounded timeout (Req 6.1)', () => {
    const jobs = asRecord(ci.doc['jobs'], 'jobs');
    const checks = asRecord(jobs['checks'], 'jobs.checks');
    expect(checks['runs-on']).toBe('ubuntu-latest');
    expect(checks['timeout-minutes']).toBe(30);
  });

  it('gives every step in every job a name (Req 6.3)', () => {
    const jobs = asRecord(ci.doc['jobs'], 'jobs');
    const unnamed: string[] = [];
    for (const [jobId, job] of Object.entries(jobs)) {
      if (!isRecord(job)) continue;
      const steps = asArray(job['steps'], `jobs.${jobId}.steps`);
      steps.forEach((step, i) => {
        if (stepName(step) === undefined) unnamed.push(`${jobId}[${String(i)}]`);
      });
    }
    expect(unnamed).toEqual([]);
  });

  it('lints with an explicit V8 heap (contracts eslint needs ~3 GB) and checks formatting', () => {
    const jobs = asRecord(ci.doc['jobs'], 'jobs');
    const checks = asRecord(jobs['checks'], 'jobs.checks');
    const steps = asArray(checks['steps'], 'jobs.checks.steps');
    const lint = steps.find((s) => stepName(s) === 'Lint');
    expect(lint).toBeDefined();
    const env = asRecord(asRecord(lint, 'Lint')['env'], 'Lint.env');
    expect(env['NODE_OPTIONS']).toBe('--max-old-space-size=4096');
    expect(steps.map(stepRun).some((r) => r.includes('pnpm format:check'))).toBe(true);
  });
  it('defines the browser, sumo, sumo-image and integration jobs (G-9, SR-09)', () => {
    const jobs = asRecord(ci.doc['jobs'], 'jobs');
    expect(Object.keys(jobs).sort()).toEqual(
      ['checks', 'integration', 'sumo', 'sumo-image', 'web-browser'].sort(),
    );
    const runsOf = (jobId: string): string[] =>
      asArray(asRecord(jobs[jobId], jobId)['steps'], `${jobId}.steps`).map(stepRun);
    const has = (jobId: string, needle: string): boolean =>
      runsOf(jobId).some((r) => r.includes(needle));
    for (const jobId of Object.keys(jobs)) {
      const timeout = asRecord(jobs[jobId], jobId)['timeout-minutes'];
      expect(typeof timeout === 'number' && timeout > 0, `${jobId} timeout`).toBe(true);
    }
    expect(has('web-browser', 'playwright install --with-deps chromium')).toBe(true);
    expect(has('web-browser', 'test:browser')).toBe(true);
    expect(has('web-browser', 'build:test')).toBe(true);
    expect(has('sumo', 'uv run pytest -m sumo')).toBe(true);
    expect(has('sumo', 'uv sync --all-packages --locked')).toBe(true);
    expect(has('integration', 'services/api/test/local/compose.yaml up')).toBe(true);
    expect(has('integration', 'services/comparison/test/local/compose.yaml up')).toBe(true);
    expect(has('integration', 'services/simulation/test/local/compose.yaml up')).toBe(true);
    expect(has('integration', '@simtj/simulation test:ddb')).toBe(true);
    expect(has('checks', 'DynamoDB Local') || has('checks', 'compose.yaml up')).toBe(true);
    // The image job builds from the repository root and runs the container test.
    const imageSteps = asArray(asRecord(jobs['sumo-image'], 'sumo-image')['steps'], 'steps');
    const build = imageSteps.find((s) => stepName(s) === 'Build SUMO image (arm64, no push)');
    const withBlock = asRecord(asRecord(build, 'build')['with'], 'with');
    expect(withBlock['context']).toBe('.');
    expect(withBlock['file']).toBe('containers/sumo-runner/Dockerfile');
    expect(withBlock['push']).toBe(false);
    expect(has('sumo-image', 'containers/sumo-runner/scripts/test-image.sh')).toBe(true);
  });
  it('includes every gate step from 6.3–6.7, each individually named', () => {
    const jobs = asRecord(ci.doc['jobs'], 'jobs');
    const checks = asRecord(jobs['checks'], 'jobs.checks');
    const steps = asArray(checks['steps'], 'jobs.checks.steps');
    // The run-command text of every step, joined, is the search surface for the
    // gates; each gate must also appear as a *named* step (asserted above).
    const runs = steps.map(stepRun);
    const hasRun = (needle: string): boolean => runs.some((r) => r.includes(needle));

    // 6.3 — TypeScript gates.
    expect(hasRun('pnpm install --frozen-lockfile')).toBe(true);
    expect(hasRun('pnpm build')).toBe(true);
    expect(hasRun('pnpm lint')).toBe(true);
    expect(hasRun('pnpm typecheck')).toBe(true);
    expect(hasRun('pnpm test')).toBe(true);
    // 6.3 — Python gates.
    expect(hasRun('uv sync --all-packages --locked')).toBe(true);
    expect(hasRun('uv run pytest')).toBe(true);
    expect(hasRun('uv run ruff check')).toBe(true);
    expect(hasRun('uv run ruff format --check')).toBe(true);
    // 6.4 — contract drift.
    expect(hasRun('@simtj/contracts check:generated')).toBe(true);
    // 6.5 — credential-free synth of both environments.
    expect(hasRun('synth -c env=dev')).toBe(true);
    expect(hasRun('synth -c env=demo')).toBe(true);
    // 6.6 — Guard validate + rule tests.
    expect(hasRun('cfn-guard validate')).toBe(true);
    // The rule tests run through `scripts/ci/guard-rule-tests.sh`, which calls `cfn-guard test` once
    // per rule file: `cfn-guard test` fails with an I/O error when given two directories.
    expect(hasRun('scripts/ci/guard-rule-tests.sh')).toBe(true);
    expect(
      readFileSync(
        join(dirname(WORKFLOWS_DIR), '..', 'scripts', 'ci', 'guard-rule-tests.sh'),
        'utf8',
      ),
    ).toContain('cfn-guard test --rules-file');
    // 6.7 — secret scan over the PR diff range and the synthesized output.
    expect(hasRun('gitleaks git --log-opts "origin/main..HEAD"')).toBe(true);
    expect(hasRun('gitleaks dir cdk.out')).toBe(true);

    // Each gate is its own named step, so a failure names itself: assert the
    // named steps that carry the above commands all have non-empty names.
    const namedRunSteps = steps.filter((s) => stepRun(s).length > 0);
    for (const step of namedRunSteps) {
      const name = stepName(step);
      expect(typeof name === 'string' && name.length > 0).toBe(true);
    }
  });
});

// ===========================================================================
// Deploy pipeline — deploy.yml.
// ===========================================================================

describe('Feature: infrastructure-security — deploy pipeline (deploy.yml)', () => {
  const deploy = workflow('deploy.yml');

  it('is named and runs ONLY on workflow_dispatch (Req 15.2)', () => {
    expect(deploy.doc['name']).toBe('deploy');
    const on = asRecord(deploy.doc['on'], 'on');
    expect(Object.keys(on)).toEqual(['workflow_dispatch']);
    // Belt and braces: no automatic trigger survives anywhere in the file.
    expect(deploy.text).not.toMatch(/^\s*push:/m);
    expect(deploy.text).not.toMatch(/pull_request/);
    expect(deploy.text).not.toMatch(/schedule:/);
  });

  it('offers exactly the dev and demo environment choice input (Req 15.2)', () => {
    const on = asRecord(deploy.doc['on'], 'on');
    const dispatch = asRecord(on['workflow_dispatch'], 'on.workflow_dispatch');
    const inputs = asRecord(dispatch['inputs'], 'on.workflow_dispatch.inputs');
    const environment = asRecord(inputs['environment'], 'inputs.environment');
    expect(environment['type']).toBe('choice');
    expect(asArray(environment['options'], 'inputs.environment.options')).toEqual(['dev', 'demo']);
    expect(environment['required']).toBe(true);
  });

  it('offers a `stacks` input defaulting to all, resolved by the allowlist script', () => {
    const on = asRecord(deploy.doc['on'], 'on');
    const dispatch = asRecord(on['workflow_dispatch'], 'on.workflow_dispatch');
    const inputs = asRecord(dispatch['inputs'], 'on.workflow_dispatch.inputs');
    const stacks = asRecord(inputs['stacks'], 'inputs.stacks');
    expect(stacks['type']).toBe('string');
    expect(stacks['default']).toBe('all');
    for (const jobName of ['plan', 'deploy']) {
      const jobs = asRecord(deploy.doc['jobs'], 'jobs');
      const job = asRecord(jobs[jobName], `jobs.${jobName}`);
      const steps = asArray(job['steps'], `jobs.${jobName}.steps`);
      const runs = steps.map(stepRun);
      const resolveIdx = runs.findIndex((r) => r.includes('scripts/resolve-stacks.sh'));
      const gatesIdx = runs.findIndex((r) => r.includes('deploy-gates.sh'));
      expect(resolveIdx).toBeGreaterThanOrEqual(0);
      // The selector must exist before anything reads it.
      expect(resolveIdx).toBeLessThan(gatesIdx);
      // The input reaches the script through env, never through the command line.
      const resolveStep = JSON.stringify(steps[resolveIdx]);
      expect(resolveStep).toContain('"STACKS_INPUT":"${{ inputs.stacks }}"');
    }
    // No run line interpolates the raw input into a shell command.
    expect(deploy.text).not.toMatch(/run:[^\n]*\$\{\{\s*inputs\.stacks/);
    // Both cdk calls consume the validated selector and nothing hardcodes --all.
    expect(deploy.text).toMatch(/infrastructure diff \$\{STACK_SELECTOR\}/);
    expect(deploy.text).not.toMatch(/cdk deploy --all/);
  });
  it('declares read-only workflow permissions (Req 15.7)', () => {
    const permissions = asRecord(deploy.doc['permissions'], 'permissions');
    expect(permissions['contents']).toBe('read');
    expect(Object.keys(permissions)).not.toContain('id-token');
  });

  it('binds plan to the "<env>-plan" environment and the diff role (Req 15.3)', () => {
    const jobs = asRecord(deploy.doc['jobs'], 'jobs');
    const plan = asRecord(jobs['plan'], 'jobs.plan');
    expect(plan['environment']).toBe('${{ inputs.environment }}-plan');
    const perms = asRecord(plan['permissions'], 'jobs.plan.permissions');
    expect(perms['id-token']).toBe('write');
    const steps = asArray(plan['steps'], 'jobs.plan.steps');
    const assumes = steps.some((s) =>
      stepWithText(s).includes('arn:aws:iam::${{ vars.AWS_ACCOUNT_ID }}:role/SimTJ-Shared-Diff'),
    );
    expect(assumes).toBe(true);
    expectAccountGuardBeforeOidc(steps);
  });

  it('binds deploy to the "<env>" environment, needs plan, and the deploy role (Req 15.3)', () => {
    const jobs = asRecord(deploy.doc['jobs'], 'jobs');
    const deployJob = asRecord(jobs['deploy'], 'jobs.deploy');
    expect(deployJob['environment']).toBe('${{ inputs.environment }}');
    expect(deployJob['needs']).toBe('plan');
    const perms = asRecord(deployJob['permissions'], 'jobs.deploy.permissions');
    expect(perms['id-token']).toBe('write');
    const steps = asArray(deployJob['steps'], 'jobs.deploy.steps');
    const assumes = steps.some((s) =>
      stepWithText(s).includes(
        'arn:aws:iam::${{ vars.AWS_ACCOUNT_ID }}:role/SimTJ-Shared-Deploy-${{ inputs.environment }}',
      ),
    );
    expect(assumes).toBe(true);
    expectAccountGuardBeforeOidc(steps);
  });

  it('runs deploy-gates.sh and cdk diff BEFORE cdk deploy in the deploy job (Req 15.3)', () => {
    const jobs = asRecord(deploy.doc['jobs'], 'jobs');
    const deployJob = asRecord(jobs['deploy'], 'jobs.deploy');
    const steps = asArray(deployJob['steps'], 'jobs.deploy.steps');
    const runs = steps.map(stepRun);

    const gatesIdx = runs.findIndex((r) => r.includes('deploy-gates.sh'));
    const diffIdx = runs.findIndex((r) => r.includes('infrastructure diff'));
    const deployIdx = runs.findIndex((r) => r.includes('cdk deploy ${STACK_SELECTOR}'));

    expect(gatesIdx).toBeGreaterThanOrEqual(0);
    expect(diffIdx).toBeGreaterThanOrEqual(0);
    expect(deployIdx).toBeGreaterThanOrEqual(0);
    // Ordering is the whole point: the gates and the diff a reviewer reads must
    // come before the mutation.
    expect(gatesIdx).toBeLessThan(deployIdx);
    expect(diffIdx).toBeLessThan(deployIdx);
  });

  it('references no static AWS access-key secret (Req 16.5)', () => {
    // The deploy authenticates through OIDC only. A static-key secret reference
    // would look like `${{ secrets.AWS_ACCESS_KEY_ID }}`; none may exist. The
    // ci.yml empty-string unset (`AWS_ACCESS_KEY_ID: ''`) is a different thing
    // and is intentionally out of scope for this lexical check.
    expect(deploy.text).not.toMatch(/secrets\.AWS_ACCESS_KEY_ID/);
    expect(deploy.text).not.toMatch(/secrets\.AWS_SECRET_ACCESS_KEY/);
    expect(deploy.text).not.toMatch(/secrets\.AWS_SESSION_TOKEN/);
  });
  it('passes optional -c values with an UNSET fallback, identically in plan and deploy', () => {
    // An unset repository variable renders as an empty string; lib/config.ts
    // rejects `-c sumoImageDigest=` but accepts the `UNSET` sentinel.
    expect(deploy.text).not.toMatch(/-c \w+="\$\{\{\s*vars\.\w*_DIGEST\s*\}\}"/);
    const bareOptional =
      /-c (?:sumoImageDigest|planningImageDigest|evaluationImageDigest|webHostedZoneId|tileApiKey|sesHostedZoneId)="\$\{\{(?![^}]*\|\|\s*'UNSET')/;
    expect(deploy.text).not.toMatch(bareOptional);
    const contextArgs = (jobName: string): string[][] => {
      const jobs = asRecord(deploy.doc['jobs'], 'jobs');
      const job = asRecord(jobs[jobName], `jobs.${jobName}`);
      return asArray(job['steps'], `jobs.${jobName}.steps`)
        .map(stepRun)
        .filter((r) => /infrastructure (diff|exec cdk deploy)/.test(r))
        .map((r) =>
          [...r.matchAll(/-c (\w+)="([^"]*)"/g)].map((m) => `${m[1] ?? ''}=${m[2] ?? ''}`),
        );
    };
    const planSets = contextArgs('plan');
    const deploySets = contextArgs('deploy');
    expect(planSets).toHaveLength(1);
    expect(deploySets).toHaveLength(2);
    expect(planSets[0]?.length).toBeGreaterThanOrEqual(8);
    for (const set of deploySets) expect(set).toEqual(planSets[0]);
  });
  it('does not let the plan diff pipe to tee mask a failing cdk diff', () => {
    const jobs = asRecord(deploy.doc['jobs'], 'jobs');
    const plan = asRecord(jobs['plan'], 'jobs.plan');
    const run = asArray(plan['steps'], 'jobs.plan.steps')
      .map(stepRun)
      .find((r) => r.includes('| tee'));
    expect(run).toBeDefined();
    expect(run).toMatch(/set -o pipefail/);
  });
  it('passes the built SPA directory (absolute) to every cdk diff and deploy', () => {
    const calls = deploy.text.match(/-c webDistPath="\$GITHUB_WORKSPACE\/apps\/web\/dist"/g) ?? [];
    // plan diff, deploy diff, deploy.
    expect(calls).toHaveLength(3);
    // Each job builds the workspace (vite production build -> apps/web/dist) first.
    expect(deploy.text.match(/run: pnpm build/g) ?? []).toHaveLength(2);
  });

  it('sets requireBuiltCode=true on every cdk diff and deploy, and builds every Lambda in both jobs', () => {
    expect(deploy.text.match(/-c requireBuiltCode=true/g) ?? []).toHaveLength(3);
    const jobs = asRecord(deploy.doc['jobs'], 'jobs');
    for (const jobName of ['plan', 'deploy']) {
      const job = asRecord(jobs[jobName], `jobs.${jobName}`);
      const runs = asArray(job['steps'], `jobs.${jobName}.steps`).map(stepRun);
      const at = (needle: string): number => runs.findIndex((r) => r.includes(needle));
      const firstCdk = runs.findIndex((r) => /infrastructure (diff|exec cdk deploy)/.test(r));
      for (const needle of [
        'node scripts/bundle-comparison.mjs',
        'node scripts/bundle-iot-authorizer.mjs',
        'uv run python services/agents/planning/build.py',
        'uv run python services/agents/evaluation/build.py',
        'node scripts/check-lambda-bundles.mjs',
      ]) {
        expect(at(needle), `${jobName}: ${needle}`).toBeGreaterThan(at('pnpm build'));
        expect(at(needle), `${jobName}: ${needle} before cdk`).toBeLessThan(firstCdk);
      }
      // The load check runs after every bundle step so it sees the final code.
      for (const needle of [
        'node scripts/bundle-comparison.mjs',
        'node scripts/bundle-iot-authorizer.mjs',
        'uv run python services/agents/evaluation/build.py',
      ]) {
        expect(
          at('node scripts/check-lambda-bundles.mjs'),
          `${jobName}: check after ${needle}`,
        ).toBeGreaterThan(at(needle));
      }
    }
  });
});
// ===========================================================================
// Scoped checks — scoped-checks.yml.
//
// A manual, per-area subset of the CI gate. It must stay dispatch-only, hold no
// credentials, run the secrets scan in every scope, and must not have weakened
// ci.yml, which remains the only gate for pull requests into main.
// ===========================================================================
describe('Feature: infrastructure-security — scoped checks (scoped-checks.yml)', () => {
  const scoped = workflow('scoped-checks.yml');
  const jobs = asRecord(scoped.doc['jobs'], 'jobs');
  const SCOPES = ['contracts', 'api', 'planning', 'web', 'infra', 'editor-web'];
  const jobSteps = (id: string): YamlValue[] =>
    asArray(asRecord(jobs[id], `jobs.${id}`)['steps'], `jobs.${id}.steps`);

  it('runs ONLY on workflow_dispatch with a required scope choice and an optional ref', () => {
    const on = asRecord(scoped.doc['on'], 'on');
    expect(Object.keys(on)).toEqual(['workflow_dispatch']);
    const inputs = asRecord(
      asRecord(on['workflow_dispatch'], 'workflow_dispatch')['inputs'],
      'inputs',
    );
    const scope = asRecord(inputs['scope'], 'inputs.scope');
    expect(scope['type']).toBe('choice');
    expect(scope['required']).toBe(true);
    expect(scope['options']).toEqual(SCOPES);
    expect(asRecord(inputs['ref'], 'inputs.ref')['required']).toBe(false);
    expect(scoped.text).not.toMatch(/^ {2}(push|pull_request|schedule):/m);
  });
  it('declares read-only permissions and has no id-token, AWS role or static key', () => {
    expect(asRecord(scoped.doc['permissions'], 'permissions')).toEqual({ contents: 'read' });
    expect(scoped.text).not.toMatch(/id-token|role-to-assume|configure-aws-credentials/);
    expect(scoped.text).not.toMatch(/secrets\./);
    expect(scoped.text).not.toMatch(/AWS_ACCESS_KEY_ID: (?!'')/);
  });
  it('cancels superseded runs and bounds every job with a timeout', () => {
    const concurrency = asRecord(scoped.doc['concurrency'], 'concurrency');
    expect(concurrency['cancel-in-progress']).toBe(true);
    expect(concurrency['group'] as string).toContain('inputs.scope');
    for (const id of SCOPES) {
      const job = asRecord(jobs[id], id);
      expect(job['runs-on']).toBe('ubuntu-latest');
      expect(typeof job['timeout-minutes']).toBe('number');
    }
  });
  it('has exactly one job per scope, each gated on that scope', () => {
    expect(Object.keys(jobs)).toEqual(SCOPES);
    for (const id of SCOPES) {
      expect(asRecord(jobs[id], id)['if']).toBe(`inputs.scope == '${id}'`);
    }
  });
  it('runs the secrets scan on the diff in every scope', () => {
    for (const id of SCOPES) {
      const runs = jobSteps(id).map(stepRun);
      expect(runs.some((r) => r.includes('gitleaks git --log-opts "origin/main..HEAD"'))).toBe(
        true,
      );
    }
  });
  it('uses .nvmrc, uv --locked and the CI build prerequisites where a scope needs them', () => {
    for (const id of ['contracts', 'api', 'planning', 'web', 'infra', 'editor-web']) {
      expect(JSON.stringify(jobSteps(id))).toContain('.nvmrc');
      expect(jobSteps(id).map(stepRun)).toContain('pnpm install --frozen-lockfile');
    }
    for (const id of SCOPES) {
      expect(jobSteps(id).map(stepRun)).toContain('uv sync --all-packages --locked');
    }
    for (const id of ['api', 'web', 'editor-web']) {
      expect(jobSteps(id).map(stepRun)).toContain('pnpm prebuild-deps');
    }
    // planning builds only the scenario-engine its evals call, after install.
    const planning = jobSteps('planning').map(stepRun);
    const build = planning.indexOf('pnpm --filter "@simtj/scenario-engine..." build');
    expect(build).toBeGreaterThan(planning.indexOf('pnpm install --frozen-lockfile'));
    expect(build).toBeLessThan(
      planning.indexOf('uv run pytest services/agents/planning -m "not sumo and not ddb"'),
    );
  });
  it('never interpolates the ref or scope input into a script', () => {
    // `${{ inputs.* }}` may appear in `with:`, `if:`, `group:` and `env:` only.
    for (const wf of [scoped]) {
      for (const id of SCOPES) {
        for (const s of jobSteps(id)) {
          expect(stepRun(s)).not.toMatch(/\$\{\{\s*(inputs|github\.event)/);
        }
      }
      expect(wf.text).toMatch(/REF_INPUT: \$\{\{ inputs\.ref \}\}/);
    }
  });
  it('leaves the ci.yml gate intact (jobs and gate steps unchanged in semantics)', () => {
    const ci = workflow('ci.yml');
    const ciJobs = asRecord(ci.doc['jobs'], 'jobs');
    expect(Object.keys(ciJobs)).toEqual([
      'checks',
      'sumo-image',
      'sumo',
      'web-browser',
      'integration',
    ]);
    const names = asArray(asRecord(ciJobs['checks'], 'checks')['steps'], 'steps').map(stepName);
    for (const required of [
      'Install dependencies',
      'Build',
      'Lint',
      'Format check',
      'Typecheck',
      'Test',
      'Pytest',
      'Ruff check',
      'Ruff format check',
      'Contract drift check',
      'Synth dev',
      'Synth demo',
      'Guard check (synthesized templates)',
      'Guard rule tests',
      'Secrets scan (diff)',
      'Secrets scan (cdk.out)',
    ]) {
      expect(names).toContain(required);
    }
  });
});
