import * as contracts from '@simtj/contracts';
import * as realtime from '@simtj/realtime';
import { describe, expect, it } from 'vitest';

// Names the suite needs, with the request ID that delivers each missing one.
const CONTRACT_NAMES = [
  'ROLES', 'PERMISSIONS', 'authorize', 'AUTHZ_REASON_ERROR_CODE', 'RUN_TRANSITIONS',
  'D02_METRICS', 'METRIC_UNITS', 'COMPARABILITY_FIELDS', 'CURRENT_SCHEMA_VERSION', 'parseContract',
] as const;
const REALTIME_NAMES: ReadonlyArray<readonly [string, string]> = [
  ['buildRunTopics', 'R-RT-1'],
  ['authorizerNameFor', 'R-RT-1'],
  ['createAuthorizerHandler', 'R-RT-1'],
  ['decideConnection', 'R-RT-1'],
];

describe('contract prerequisites', () => {
  it('exports every contracts name the suite imports', () => {
    const missing = CONTRACT_NAMES.filter((n) => !(n in contracts));
    expect(missing, `missing from @simtj/contracts: ${missing.join(', ')}`).toEqual([]);
  });
  it('exports every realtime name the suite imports', () => {
    const missing = REALTIME_NAMES.filter(([n]) => !(n in realtime)).map(([n, id]) => `${n} (${id})`);
    expect(missing, `missing from @simtj/realtime: ${missing.join(', ')}`).toEqual([]);
  });
});
