// DC-33: the AI request contracts, the G-08 page contracts and the optional
// EvaluationReport / PlanningProposal additions. Example tests per requirement
// (happy path, invalid input with the documented field code, a fixture boundary),
// the walk of `fixtures/evaluation/`, and four properties:
//
//   Property 41: a generated EvaluationRequestView parses, and moving it to another
//     status breaks exactly the couplings that status owns.
//   Property 42: a generated PlanningRequestView parses, and the same holds.
//   Property 43: a CreateEvaluationRequest of either form parses; adding the other
//     form's field is rejected at /comparisonId.
//   Property 44: an EvaluationReport with finding outcomes parses; flipping one
//     outcome away from the delta sign is rejected at /findings/{k}/outcome.
//
// Validates: ai-evaluation-agent X-02, scenario-comparison CR-13 and G-08, ai-planning-agent data model
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CONTRACTS,
  EVALUATION_REQUEST_STATUSES,
  GOAL_METRIC,
  MAX_INSUFFICIENT_RUNS,
  MAX_PAGE_LIMIT,
  PLANNING_GOALS,
  PLANNING_REQUEST_STATUSES,
  checkReportAgainstComparison,
  parseContract,
  type ComparisonResult,
  type ContractName,
  type EvaluationReport,
} from '../index.js';
import { CONTRACT_FIXTURES_DIR } from '../fixtures-path.js';
import {
  createEvaluationRequestArbitrary,
  evaluationReportWithExtrasArbitrary,
  evaluationRequestViewArbitrary,
  planningRequestViewArbitrary,
} from '../testing/index.js';

const NEW_CONTRACTS = [
  'RunPage',
  'ScenarioPage',
  'CreateEvaluationRequest',
  'EvaluationRequestAccepted',
  'EvaluationRequestView',
  'PlanningRequestAccepted',
  'PlanningRequestView',
] as const satisfies readonly ContractName[];

function fieldPairs(name: ContractName, doc: unknown): [string, string][] {
  const result = parseContract(name, doc);
  if (result.ok) return [];
  return result.issues.fieldErrors.map((fe): [string, string] => [fe.path, fe.code]);
}

describe('registration (G-08, CR-13)', () => {
  it.each(NEW_CONTRACTS)('%s is a registered unversioned contract', (name) => {
    expect(CONTRACTS[name].currentVersion).toBeNull();
    expect(['request', 'view']).toContain(CONTRACTS[name].kind);
  });
  it('the request is a request and the rest are views', () => {
    expect(CONTRACTS.CreateEvaluationRequest.kind).toBe('request');
    expect(CONTRACTS.EvaluationRequestView.kind).toBe('view');
    expect(CONTRACTS.RunPage.kind).toBe('view');
  });
});

describe('G-09: the page field is nextCursor, never nextToken', () => {
  it('RunPage and ScenarioPage reject nextToken in place of nextCursor', () => {
    for (const name of ['RunPage', 'ScenarioPage'] as const) {
      expect(fieldPairs(name, { items: [], nextToken: null })).toEqual(
        expect.arrayContaining([
          ['/nextCursor', 'REQUIRED'],
          ['/nextToken', 'UNDECLARED_PROPERTY'],
        ]),
      );
    }
  });
  it('accepts an empty last page and rejects a page over MAX_PAGE_LIMIT', () => {
    expect(parseContract('RunPage', { items: [], nextCursor: null }).ok).toBe(true);
    expect(
      fieldPairs('ScenarioPage', {
        items: new Array(MAX_PAGE_LIMIT + 1).fill({}),
        nextCursor: null,
      }),
    ).toEqual(expect.arrayContaining([['/items', 'TOO_MANY_ITEMS']]));
  });
});

describe('vocabulary', () => {
  it('GOAL_METRIC maps every planning goal to its D-02 metric', () => {
    expect(Object.keys(GOAL_METRIC)).toEqual([...PLANNING_GOALS]);
    expect(GOAL_METRIC.increase_throughput).toBe('throughputVehicles');
  });
  it('the planning status set is the evaluation set without INSUFFICIENT_DATA', () => {
    expect(PLANNING_REQUEST_STATUSES).toEqual(
      EVALUATION_REQUEST_STATUSES.filter((s) => s !== 'INSUFFICIENT_DATA'),
    );
  });
  it('MAX_INSUFFICIENT_RUNS is 1 + 6 per comparison run', () => {
    expect(MAX_INSUFFICIENT_RUNS).toBe(25);
  });
});

describe('fixtures/evaluation (consumed by the evaluation product agent and the Report_Panel)', () => {
  interface IndexFile {
    valid: { file: string; contract: ContractName }[];
    invalid: {
      file: string;
      contract: ContractName;
      paths: string[];
      fieldCodes: Record<string, string>;
    }[];
  }
  const dir = join(CONTRACT_FIXTURES_DIR, 'evaluation');
  const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as IndexFile;
  const read = (file: string): unknown => JSON.parse(readFileSync(join(dir, file), 'utf8'));

  it('has a valid fixture for every EvaluationRequestView status', () => {
    const statuses = new Set(
      index.valid
        .filter((e) => e.contract === 'EvaluationRequestView')
        .map((e) => (read(e.file) as { status: string }).status),
    );
    expect([...statuses].sort()).toEqual([...EVALUATION_REQUEST_STATUSES].sort());
  });
  it.each(index.valid.map((e) => [e.file, e] as const))('%s parses', (_file, entry) => {
    expect(fieldPairs(entry.contract, read(entry.file))).toEqual([]);
  });
  it.each(index.invalid.map((e) => [e.file, e] as const))('%s fails as listed', (_file, entry) => {
    const pairs = fieldPairs(entry.contract, read(entry.file));
    expect(pairs.map(([path]) => path).sort()).toEqual([...entry.paths].sort());
    for (const [path, code] of Object.entries(entry.fieldCodes)) {
      expect(pairs).toContainEqual([path, code]);
    }
  });
});

describe('EvaluationReport additions', () => {
  const base = (): EvaluationReport => {
    const view = JSON.parse(
      readFileSync(join(CONTRACT_FIXTURES_DIR, 'evaluation/valid/view-succeeded.json'), 'utf8'),
    ) as { report: EvaluationReport };
    return view.report;
  };
  it('parses a report written before the additions (all optional)', () => {
    const legacy: Record<string, unknown> = { ...base() };
    for (const key of [
      'numericDeltasRef',
      'goal',
      'locale',
      'scenarioVersionIds',
      'comparabilityNotes',
      'caveats',
      'recommendation',
      'modelId',
      'promptVersion',
      'toolSetVersion',
    ]) {
      Reflect.deleteProperty(legacy, key);
    }
    expect(fieldPairs('EvaluationReport', legacy)).toEqual([]);
  });
  it('accepts goal null (a request sent without a goal)', () => {
    expect(fieldPairs('EvaluationReport', { ...base(), goal: null })).toEqual([]);
  });
  it('checkReportAgainstComparison compares a finding outcome with the delta entry', () => {
    const report = base();
    const finding = report.findings[0];
    if (finding === undefined) throw new Error('fixture has a finding');
    const comparison = {
      comparisonId: report.comparisonId,
      comparisonKind: report.comparisonKind,
      comparable: report.comparable,
      deltas: [
        {
          candidateRunId: finding.candidateRunId,
          metric: finding.metric,
          unit: finding.unit,
          baseline: finding.baseline,
          candidate: finding.candidate,
          delta: finding.delta,
          outcome: 'IMPROVED',
        },
      ],
    } as unknown as ComparisonResult;
    expect(checkReportAgainstComparison(report, comparison)).toBeNull();
    const regressed = { ...report, findings: [{ ...finding, outcome: 'REGRESSED' as const }] };
    expect(checkReportAgainstComparison(regressed, comparison)).toEqual({
      path: '/findings/0/outcome',
      reason: 'VALUE_MISMATCH',
    });
    // A finding with no outcome (written before DC-33) is not compared on it.
    const withoutOutcome: Record<string, unknown> = { ...finding };
    Reflect.deleteProperty(withoutOutcome, 'outcome');
    expect(
      checkReportAgainstComparison(
        { ...report, findings: [withoutOutcome as typeof finding] },
        comparison,
      ),
    ).toBeNull();
  });
});

describe('Property 41: EvaluationRequestView status couplings (Validates: ai-evaluation-agent X-02)', () => {
  it('a generated view parses and a status change breaks exactly its couplings', () => {
    fc.assert(
      fc.property(
        evaluationRequestViewArbitrary,
        fc.constantFrom(...EVALUATION_REQUEST_STATUSES),
        (view, other) => {
          expect(fieldPairs('EvaluationRequestView', view)).toEqual([]);
          if (other === view.status) return;
          const expected = new Set<string>();
          const owns: Record<string, readonly string[]> = {
            SUCCEEDED: ['/report'],
            FAILED: ['/failure'],
            INSUFFICIENT_DATA: ['/insufficientRuns', '/message', '/suggestedAction'],
            QUEUED: [],
            RUNNING: [],
          };
          for (const p of owns[view.status] ?? []) expected.add(p);
          for (const p of owns[other] ?? []) expected.add(p);
          const actual = fieldPairs('EvaluationRequestView', { ...view, status: other });
          expect(new Set(actual.map(([path]) => path))).toEqual(expected);
          for (const [, code] of actual) expect(code).toBe('INVARIANT_VIOLATED');
        },
      ),
    );
  });
});

describe('Property 42: PlanningRequestView status couplings (Validates: ai-planning-agent data model)', () => {
  it('a generated view parses and a status change breaks exactly its couplings', () => {
    fc.assert(
      fc.property(
        planningRequestViewArbitrary,
        fc.constantFrom(...PLANNING_REQUEST_STATUSES),
        (view, other) => {
          expect(fieldPairs('PlanningRequestView', view)).toEqual([]);
          if (other === view.status) return;
          const owns: Record<string, readonly string[]> = {
            SUCCEEDED: ['/proposal'],
            FAILED: ['/failure'],
            QUEUED: [],
            RUNNING: [],
          };
          const expected = new Set([...(owns[view.status] ?? []), ...(owns[other] ?? [])]);
          const actual = fieldPairs('PlanningRequestView', { ...view, status: other });
          expect(new Set(actual.map(([path]) => path))).toEqual(expected);
        },
      ),
    );
  });
});

describe('Property 43: CreateEvaluationRequest one-of (Validates: ai-evaluation-agent 1.1, 1.2)', () => {
  it('either form parses; adding the other form is rejected at /comparisonId', () => {
    fc.assert(
      fc.property(createEvaluationRequestArbitrary, (body) => {
        expect(fieldPairs('CreateEvaluationRequest', body)).toEqual([]);
        const extra =
          'comparisonId' in body
            ? { ...body, baselineRunId: 'run-extra0' }
            : { ...body, comparisonId: 'cmp-extra0' };
        expect(fieldPairs('CreateEvaluationRequest', extra)).toEqual([
          ['/comparisonId', 'INVARIANT_VIOLATED'],
        ]);
      }),
    );
  });
});

describe('Property 44: finding outcome follows the delta sign (Validates: ai-evaluation-agent X-02)', () => {
  it('flipping one outcome is rejected at that finding', () => {
    fc.assert(
      fc.property(evaluationReportWithExtrasArbitrary, (report) => {
        expect(fieldPairs('EvaluationReport', report)).toEqual([]);
        const findings = report['findings'] as { outcome?: string }[];
        const first = findings[0];
        if (first?.outcome === undefined) return;
        const flipped = first.outcome === 'IMPROVED' ? 'REGRESSED' : 'IMPROVED';
        const mutated = {
          ...report,
          findings: [{ ...first, outcome: flipped }, ...findings.slice(1)],
        };
        expect(fieldPairs('EvaluationReport', mutated)).toContainEqual([
          '/findings/0/outcome',
          'INVARIANT_VIOLATED',
        ]);
      }),
    );
  });
});
