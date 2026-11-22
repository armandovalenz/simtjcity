// G-04 / 2d-editor 18.27: the editor's committed Box_Validator parity cases, read-only, run through
// the server core `checkCreateAreaBoundary`. The server reports the committed `codes` plus any
// `serverAlsoReports` (SELF_INTERSECTING where the ring crosses itself).
import { readFileSync } from 'node:fs';
import type { Polygon } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { checkCreateAreaBoundary } from './areas.js';
import { FIXTURE_BOUNDARY } from './fixture-boundary.js';

interface Case {
  readonly name: string;
  readonly boundary: unknown;
  readonly maxStudyAreaKm2: number;
  readonly codes: readonly string[];
  readonly serverAlsoReports?: readonly string[];
}
// Extra server codes the shared file does not yet list in `serverAlsoReports` (file is read-only
// for geo-agent). Pinned exactly so a change in either direction fails; open item for the editor
// owner: add `serverAlsoReports: ["SELF_INTERSECTING"]` to `zero-width-inside` and drop this entry.
const UNLISTED_SERVER_EXTRAS: Readonly<Record<string, readonly string[]>> = {
  'zero-width-inside': ['SELF_INTERSECTING'],
};
const file = JSON.parse(
  readFileSync(
    new URL(
      '../../../../apps/web/src/features/editor/study-area/__fixtures__/boundaries.json',
      import.meta.url,
    ),
    'utf8',
  ),
) as { fixtureBoundary: unknown; cases: Case[] };

describe('checkCreateAreaBoundary over the shared boundary parity file (G-04)', () => {
  it('uses the same Fixture_Boundary as the server constant', () => {
    expect(file.fixtureBoundary).toEqual(FIXTURE_BOUNDARY);
    expect(file.cases.length).toBeGreaterThanOrEqual(10);
  });

  it.each(file.cases)('$name returns the committed codes', (c) => {
    const errors = checkCreateAreaBoundary(
      c.boundary as Polygon,
      FIXTURE_BOUNDARY,
      c.maxStudyAreaKm2,
    );
    const expected = [
      ...c.codes,
      ...(c.serverAlsoReports ?? []),
      ...(UNLISTED_SERVER_EXTRAS[c.name] ?? []),
    ].sort();
    expect(errors.map((e) => e.code).sort()).toEqual(expected);
    expect(errors.every((e) => e.path === '/boundary')).toBe(true);
  });
});
