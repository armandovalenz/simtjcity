// Algorithm drift guard (design R-05): the snapshot holds the algorithm version, the
// better-direction map, the code lists and the engine output on 3 fixed inputs. The
// test fails when any of them changes while the version is unchanged.
import { readFileSync } from 'node:fs';
import { BETTER_DIRECTION, COMPARISON_LIMITATION_CODES, DISCLOSURE_CODES } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { COMPARISON_ALGORITHM_VERSION } from '../contract-gaps.js';
import { fixedSnapshot } from '../testing/fixed-snapshots.js';
import { compareRuns } from './compare-runs.js';

export function currentAlgorithm(): Record<string, unknown> {
  const base = fixedSnapshot({ n: 1 });
  const improved = fixedSnapshot({
    n: 2,
    metrics: { meanTravelTimeSeconds: 5, throughputVehicles: 50 },
    scenarioVersionId: 'v000002',
    unroutable: 3,
  });
  const otherSeed = fixedSnapshot({ n: 3, seed: 7 });
  const demandRev = fixedSnapshot({ n: 4, demandRevisionId: 'demand-00000000000000000000000002' });
  return {
    algorithmVersion: COMPARISON_ALGORITHM_VERSION,
    betterDirection: BETTER_DIRECTION,
    disclosureCodes: DISCLOSURE_CODES,
    limitationCodes: COMPARISON_LIMITATION_CODES,
    outputs: [
      compareRuns(base, [improved]),
      compareRuns(base, [otherSeed, improved]),
      compareRuns(base, [demandRev]),
    ],
  };
}

describe('algorithm drift (R-05)', () => {
  it('matches src/engine/algorithm.snapshot.json unless the version was bumped', () => {
    const stored = JSON.parse(
      readFileSync(new URL('./algorithm.snapshot.json', import.meta.url), 'utf8'),
    ) as Record<string, unknown>;
    const current = JSON.parse(JSON.stringify(currentAlgorithm())) as Record<string, unknown>;
    if (stored['algorithmVersion'] !== current['algorithmVersion']) {
      // A bumped version is the sanctioned way to change the output: refresh the snapshot with it.
      expect.fail(
        'COMPARISON_ALGORITHM_VERSION changed: regenerate algorithm.snapshot.json in the same change',
      );
    }
    expect(current).toEqual(stored);
  });
});
