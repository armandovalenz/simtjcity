// The Fixture_Boundary (Requirement 1.14), embedded at build time. It is a copy
// of `fixtures/zona-rio/boundary.geojson`; `areas.test.ts` fails if the two
// ever differ, so the file stays the source and this constant cannot drift.
import { AxisAlignedBoxSchema, type AxisAlignedBox } from '@simtj/contracts';

export const FIXTURE_BOUNDARY: AxisAlignedBox = AxisAlignedBoxSchema.parse({
  type: 'Polygon',
  coordinates: [
    [
      [-117.025, 32.52],
      [-117.01, 32.52],
      [-117.01, 32.53],
      [-117.025, 32.53],
      [-117.025, 32.52],
    ],
  ],
});
