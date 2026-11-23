// A literal copy of fixtures/zona-rio/boundary.geojson, for tests that run in a browser and cannot
// read files. `zona-rio-boundary.test.ts` fails if this copy and the fixture ever differ.
import type { AxisAlignedBox } from '@simtj/contracts';
export const ZONA_RIO_BOUNDARY_COPY: AxisAlignedBox = {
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
};
