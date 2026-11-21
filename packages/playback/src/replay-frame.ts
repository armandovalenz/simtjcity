// Replay_Frame_Builder (Requirements 16.6, 16.14, 17.5, 17.6). Turns the Interpolator's
// vehicle states into GeoJSON point features. Position and heading are copied as they
// are; heading is never derived from consecutive positions (3.3).
import { iconClassFor, type IconClass } from './icon-class.js';
import type { VehicleState } from './interpolator.js';

export interface ReplayPointFeature {
  type: 'Feature';
  id: string;
  geometry: { type: 'Point'; coordinates: [number, number] };
  properties: { vehicleId: string; iconClass: IconClass; headingDeg: number };
}

/** One feature per state, in input order, coordinates `[lon, lat]`. */
export function buildReplayFeatures(states: readonly VehicleState[]): ReplayPointFeature[] {
  return states.map((s) => ({
    type: 'Feature',
    id: s.vehicleId,
    geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
    properties: {
      vehicleId: s.vehicleId,
      iconClass: iconClassFor(s.vehicleType),
      headingDeg: s.headingDeg,
    },
  }));
}
