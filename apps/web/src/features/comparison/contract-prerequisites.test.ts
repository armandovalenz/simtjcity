// Contract prerequisite test (task 12.1). Every name the comparison Feature_Module needs from
// `@simtj/contracts` or the shell must exist; a missing one fails naming its gap ID.
import * as contracts from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import * as shared from '../../shared';

interface Need {
  readonly gap: string;
  readonly name: string;
  readonly from: Record<string, unknown>;
}

const CONTRACT_EXPORTS: readonly (readonly [string, string])[] = [
  ['ComparisonResultSchema', 'CR-01'],
  ['ComparisonSummarySchema', 'CR-06'],
  ['ComparisonListResponseSchema', 'CR-06'],
  ['CreateComparisonRequestSchema', 'CR-03'],
  ['BETTER_DIRECTION', 'CR-02'],
  ['COMPARISON_KINDS', 'CR-05'],
  ['DELTA_PERCENT_REASONS', 'CR-04'],
  ['DISCLOSURE_CODES', 'CR-05'],
  ['LIMITATION_CODES', 'CR-05'],
  ['MAX_COMPARISON_RUNS', 'CR-05'],
  ['MAX_COMPARISON_LIST_PAGE', 'CR-05'],
  ['MAX_LINEAGE_DEPTH', 'CR-05'],
  ['METRIC_UNITS', 'existing'],
  ['D02_METRICS', 'existing'],
  ['COMPARABILITY_FIELDS', 'existing'],
  ['VEHICLE_CLASSES', 'existing'],
  ['PERMISSION_MATRIX', 'existing'],
  ['authorize', 'existing'],
  ['ID_SCHEMAS', 'existing'],
  ['parseContract', 'existing'],
  ['ScenarioVersionSchema', 'existing'],
  ['RunSchema', 'existing'],
  // Evaluation shapes that exist today (CR-13).
  ['EvaluationReportSchema', 'CR-13'],
  ['EvaluationReportListSchema', 'CR-13'],
  ['EvaluationReportSummarySchema', 'CR-13'],
  ['MAX_EVALUATION_REPORTS_PAGE', 'CR-13'],
];

const SHELL_EXPORTS: readonly string[] = [
  'useCurrentRole',
  'useCan',
  'claimSimulatedLabel',
  'announce',
  'useT',
  'useLocale',
  'defineEndpoint',
  'useApiClient',
  'ErrorMessage',
  'formatNumber',
  'formatDateTime',
  'BANNED_WORDING',
  'findBannedPhrases',
];

const NEEDS: readonly Need[] = [
  ...CONTRACT_EXPORTS.map(([name, gap]) => ({
    gap,
    name,
    from: contracts,
  })),
  ...SHELL_EXPORTS.map((name) => ({
    gap: 'shell (G-05/G-12)',
    name,
    from: shared,
  })),
];

/** Wave-5 contract names that must be registered in CONTRACTS, with the gap that requested each. */
const REGISTERED_CONTRACTS: Readonly<Record<string, string>> = {
  EvaluationRequestView: 'CR-13 / ai-evaluation X-02',
  EvaluationRequestAccepted: 'CR-13 / X-02',
  CreateEvaluationRequest: 'CR-13 / X-02',
  RunPage: 'G-08',
  ScenarioPage: 'G-08',
};

describe('Feature: scenario-comparison', () => {
  describe('comparison web feature contract prerequisites (12.1)', () => {
    it('finds every contract and shell name, reporting the gap ID of a missing one', () => {
      const missing = NEEDS.filter((n) => n.from[n.name] === undefined).map(
        (n) => `${n.gap}: ${n.name}`,
      );
      expect(missing).toEqual([]);
    });

    it('the shell Message_Catalog has the comparison namespace', async () => {
      const catalog = (await import('../../shared/i18n/en-US.json')).default as Record<
        string,
        Record<string, string>
      >;
      expect(Object.keys(catalog['comparison'] ?? {}).length).toBeGreaterThan(50);
    });

    it('registers the wave-5 contract names, reporting the gap ID of a missing one', () => {
      const registered = new Set(Object.keys(contracts.CONTRACTS));
      const missing = Object.entries(REGISTERED_CONTRACTS)
        .filter(([name]) => !registered.has(name))
        .map(([name, gap]) => `${gap}: ${name}`);
      expect(missing).toEqual([]);
    });
  });
});
