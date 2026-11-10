// Contract prerequisite test (task 1.1). It names every `@simtj/contracts` item this
// service needs and fails, naming each missing one with its gap ID, until the item
// lands. A failing row here is a REQUEST to `contracts-agent`, not a defect of this
// package; see `src/contract-gaps.ts` for the labeled stopgaps that stand in meanwhile.
import * as contracts from '@simtj/contracts';
import { describe, expect, it } from 'vitest';

/** [exported name, gap ID]. Names are checked on the package's runtime exports. */
const REQUIRED_EXPORTS: readonly (readonly [string, string])[] = [
  // CR-01, CR-09: ComparisonResult and its embedded shapes.
  ['ComparisonResultSchema', 'CR-01'],
  ['ComparisonDisclosureSchema', 'CR-09'],
  ['ComparisonLimitationSchema', 'CR-09'],
  ['ComparisonProvenanceEntrySchema', 'CR-09'],
  ['DemandTotalsEntrySchema', 'CR-09'],
  // CR-02, CR-05
  ['BETTER_DIRECTION', 'CR-02'],
  ['COMPARISON_ALGORITHM_VERSION', 'CR-05'],
  ['COMPARISON_KINDS', 'CR-05'],
  ['DEMAND_COMPARABILITY_FIELDS', 'CR-05'],
  ['DISCLOSURE_CODES', 'CR-05'],
  ['LIMITATION_CODES', 'CR-05 (the package currently exports COMPARISON_LIMITATION_CODES)'],
  ['MAX_COMPARISON_RUNS', 'CR-05'],
  ['MAX_COMPARISON_LIST_PAGE', 'CR-05'],
  ['MAX_LINEAGE_DEPTH', 'CR-05'],
  ['MAX_REQUEST_BODY_BYTES', 'CR-08'],
  // CR-03, CR-06: request and views.
  ['CreateComparisonRequestSchema', 'CR-03'],
  ['ComparisonSummarySchema', 'CR-06'],
  ['ComparisonListResponseSchema', 'CR-06'],
  // CR-11, CR-12 and existing contracts the engine reads.
  ['RunRoutabilitySchema', 'CR-11'],
  ['DemandPointerSchema', 'CR-12'],
  ['DemandRevisionManifestSchema', 'CR-12'],
  ['ScenarioVersionSchema', 'existing'],
  ['RunMetricsSchema', 'existing'],
  ['METRIC_UNITS', 'existing'],
  ['D02_METRICS', 'existing'],
  ['COMPARABILITY_FIELDS', 'existing'],
  ['ERROR_CODE_TABLE', 'existing'],
  ['PERMISSION_MATRIX', 'existing'],
  ['authorize', 'existing'],
  ['AUTHZ_REASON_ERROR_CODE', 'existing'],
  ['canonicalJson', 'existing'],
  ['sha256Hex', 'existing'],
  ['ID_PATTERNS', 'existing'],
  ['comparisonResultKey', 'existing'],
  ['demandManifestKey', 'existing'],
  ['projectItemsPartitionValue', 'existing'],
  ['PROJECT_ITEMS_PK_ATTRIBUTE', 'CR-13 (the attribute name for ProjectItemsPK)'],
];

const NEW_FIELD_ERROR_CODES = [
  'RUN_PROJECT_MISMATCH',
  'RUN_NOT_SUCCEEDED',
  'DEMAND_REVISION_NOT_DIFFERENT',
  'COMPARABILITY_MISMATCH',
] as const;

const REQUIRED_CONTRACT_NAMES = [
  'CreateComparisonRequest',
  'ComparisonSummary',
  'ComparisonListResponse',
] as const;

describe('contract prerequisites (fails by design until contracts-agent lands them)', () => {
  it.each(REQUIRED_EXPORTS)('exports %s (%s)', (name) => {
    expect(name in contracts, `@simtj/contracts does not export ${name}`).toBe(true);
  });

  it.each(NEW_FIELD_ERROR_CODES)('FIELD_ERROR_CODES has %s (CR-07)', (code) => {
    expect(
      Object.hasOwn(contracts.FIELD_ERROR_CODES, code),
      `FIELD_ERROR_CODES lacks ${code}`,
    ).toBe(true);
  });

  it.each(REQUIRED_CONTRACT_NAMES)('parseContract knows %s (CR-03, CR-06)', (name) => {
    const known = (() => {
      try {
        (contracts.parseContract as (n: string, v: unknown) => unknown)(name, {});
        return true;
      } catch {
        return false;
      }
    })();
    expect(known, `${name} is not registered with parseContract`).toBe(true);
  });
});
