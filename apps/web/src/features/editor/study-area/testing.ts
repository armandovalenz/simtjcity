// Test-only helpers for the study area box: the committed Zona Río boundary and a bounds builder.
// The 4 km² cap is NOT a code constant. The server states it at runtime (`GET /fixture-boundary`,
// `maxStudyAreaKm2`, held in the selector state as `fixture.maxKm2`). Tests pass it in, as the app does.
import { readFileSync } from 'node:fs';
import type { AxisAlignedBox } from '@simtj/contracts';
import { boundsFrom, type BoxBounds } from './box-draft';
export function zonaRioBoundary(): AxisAlignedBox {
  const file = `${process.cwd()}/../../fixtures/zona-rio/boundary.geojson`;
  return JSON.parse(readFileSync(file, 'utf8')) as AxisAlignedBox;
}
export function testBounds(maxKm2: number): BoxBounds {
  return boundsFrom({ boundary: zonaRioBoundary(), maxKm2 });
}
