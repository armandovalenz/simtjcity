// Pure derivation of the 2D live vehicle points from the `realtime.runState` snapshot. No I/O.
// Positions are WGS84 `[lon, lat]` by contract (TelemetryVehicleSchema); nothing is converted here.
import { MAX_TELEMETRY_VEHICLES } from '@simtj/contracts';
import type { RunStateSnapshot } from '../../../shared/events/run-state-snapshot';

// Structural GeoJSON types (RFC 7946). `@types/geojson` is not a dependency of this workspace; these
// are assignable to `GeoJSON.FeatureCollection<Point>` and to MapLibre's GeoJSON source data.
export interface Point {
  type: 'Point';
  coordinates: [number, number];
}
export interface Feature<G, P> {
  type: 'Feature';
  id: string;
  geometry: G;
  properties: P;
}
export interface FeatureCollection<G, P> {
  type: 'FeatureCollection';
  features: Feature<G, P>[];
}

export interface LiveVehicleProperties {
  vehicleId: string;
  speedMps: number;
  headingDeg: number;
}

export interface LiveVehiclePoints {
  points: FeatureCollection<Point, LiveVehicleProperties>;
  vehicleCount: number;
  lastSampleSimTime: number | null;
  isLive: boolean;
}

/** Internal accumulator: the points plus the telemetry sequence they came from. */
export interface LivePointsState {
  runId: string;
  sequence: number | null;
  value: LiveVehiclePoints;
}

const TERMINAL = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED']);

export const EMPTY_POINTS: FeatureCollection<Point, LiveVehicleProperties> = Object.freeze({
  type: 'FeatureCollection',
  features: [],
});

export function emptyLivePoints(runId: string): LivePointsState {
  return {
    runId,
    sequence: null,
    value: { points: EMPTY_POINTS, vehicleCount: 0, lastSampleSimTime: null, isLive: false },
  };
}

function isLiveSnapshot(snap: RunStateSnapshot): boolean {
  const d = snap.displayedState;
  return (
    snap.connection?.kind === 'connected' &&
    d.phase === 'live' &&
    !d.stale &&
    d.status !== null &&
    !TERMINAL.has(d.status)
  );
}

/**
 * Fold one snapshot into the state. The newest sample replaces the previous one entirely, so
 * vehicles absent from it disappear. A sample whose sequence is not higher than the one already
 * applied is ignored. Output is capped at MAX_TELEMETRY_VEHICLES, one point per vehicleId (last
 * occurrence wins).
 */
export function foldLivePoints(
  prev: LivePointsState,
  snap: RunStateSnapshot | null,
): LivePointsState {
  if (snap === null || snap.runId !== prev.runId) return prev;
  const d = snap.displayedState;
  const isLive = isLiveSnapshot(snap);
  const seq = d.lastTelemetrySequence;
  const sample = d.latestTelemetry;
  const fresh = sample !== null && seq !== null && (prev.sequence === null || seq > prev.sequence);

  if (!fresh) {
    if (prev.value.isLive === isLive) return prev;
    return { ...prev, value: { ...prev.value, isLive } };
  }

  const byId = new Map<string, Feature<Point, LiveVehicleProperties>>();
  for (const v of sample.vehicles) {
    byId.set(v.vehicleId, {
      type: 'Feature',
      id: v.vehicleId,
      geometry: { type: 'Point', coordinates: [v.position[0], v.position[1]] },
      properties: { vehicleId: v.vehicleId, speedMps: v.speedMps, headingDeg: v.headingDeg },
    });
  }
  const features = [...byId.values()].slice(0, MAX_TELEMETRY_VEHICLES);
  return {
    runId: prev.runId,
    sequence: seq,
    value: {
      points: { type: 'FeatureCollection', features },
      vehicleCount: features.length,
      lastSampleSimTime: sample.simTimeSeconds,
      isLive,
    },
  };
}
