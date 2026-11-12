// @vitest-environment node
// Task 16.8: the committed Box_Validator parity cases (Requirement 18.27). The editor imports the
// validator from `@simtj/geospatial`; geo-agent runs the same file through
// `checkCreateAreaBoundary` (G-04), which also reports SELF_INTERSECTING where the ring crosses
// itself. This test fails when the codes differ from the committed ones.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { AxisAlignedBoxSchema } from '@simtj/contracts';
import { validateStudyAreaBox } from '@simtj/geospatial';
import { describe, expect, it } from 'vitest';

interface Case {
  readonly name: string;
  readonly boundary: unknown;
  readonly maxStudyAreaKm2: number;
  readonly codes: readonly string[];
}
const file = JSON.parse(
  readFileSync(new URL('./__fixtures__/boundaries.json', import.meta.url), 'utf8'),
) as { fixtureBoundary: unknown; cases: Case[] };
const fixture = AxisAlignedBoxSchema.parse(file.fixtureBoundary);
const SERVER_FIXTURE = JSON.parse(
  readFileSync(
    new URL('../../../../../../fixtures/zona-rio/boundary.geojson', import.meta.url),
    'utf8',
  ),
) as unknown;

describe('Feature: 2d-editor Box_Validator parity fixture (18.27)', () => {
  it('holds at least 10 boundaries, the Fixture_Boundary itself and one box per code', () => {
    expect(file.cases.length).toBeGreaterThanOrEqual(10);
    expect(file.fixtureBoundary).toEqual(SERVER_FIXTURE);
    expect(file.cases.some((c) => isDeepStrictEqual(c.boundary, SERVER_FIXTURE))).toBe(true);
    for (const code of ['NOT_A_BOX', 'OUTSIDE_FIXTURE_BOUNDARY', 'AREA_TOO_LARGE']) {
      expect(
        file.cases.some((c) => c.codes.length === 1 && c.codes[0] === code),
        code,
      ).toBe(true);
    }
  });

  it.each(file.cases)('$name returns its committed codes', (c) => {
    const result = validateStudyAreaBox(c.boundary, fixture, c.maxStudyAreaKm2);
    expect([...result.codes].sort()).toEqual([...c.codes].sort());
    expect(result.valid).toBe(c.codes.length === 0);
  });
});
