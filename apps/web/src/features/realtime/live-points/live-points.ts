// Pure derivation of the 2D live vehicle points from the `realtime.runState` snapshot. No I/O.
// Positions are WGS84 `[lon, lat]` by contract (TelemetryVehicleSchema); nothing is converted here.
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
  /** Absent when the runner did not send one; the map then draws a generic marker. */
  vehicleType?: string;
  speedMps: number;
  headingDeg: number;
  /** Position and heading in the previous sample; absent for a vehicle new in this sample. */
  prevLon?: number;
  prevLat?: number;
  prevHeadingDeg?: number;
}

export interface LiveVehiclePoints {
  points: FeatureCollection<Point, LiveVehicleProperties>;
  vehicleCount: number;
  lastSampleSimTime: number | null;
  isLive: boolean;
  /** Wall-clock ms (`Date.now()`) when the current sample completed; `null` before the first. */
  sampleReceivedAtMs: number | null;
  /** Measured wall ms between the last two samples; 2000 until two have arrived. */
  sampleIntervalMs: number;
}

export const DEFAULT_SAMPLE_INTERVAL_MS = 2000;

interface PrevVehicle {
  lon: number;
  lat: number;
  headingDeg: number;
}

/** Internal accumulator: the points plus the telemetry sequence they came from. */
export interface LivePointsState {
  runId: string;
  sequence: number | null;
  value: LiveVehiclePoints;
  /** Vehicles of the sample before `value`, for interpolation. */
  prevById: ReadonlyMap<string, PrevVehicle>;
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
    value: {
      points: EMPTY_POINTS,
      vehicleCount: 0,
      lastSampleSimTime: null,
      isLive: false,
      sampleReceivedAtMs: null,
      sampleIntervalMs: DEFAULT_SAMPLE_INTERVAL_MS,
    },
    prevById: new Map(),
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
 * Fold one snapshot into the state. The newest assembled sample replaces the previous one entirely,
 * so vehicles absent from it disappear. A sample whose sequence is not higher than the one already
 * applied is ignored. Every vehicle is kept, one point per vehicleId (last occurrence wins); each
 * carries its position in the previous sample for interpolation. `nowMs` is wall-clock time.
 */
export function foldLivePoints(
  prev: LivePointsState,
  snap: RunStateSnapshot | null,
  nowMs: number = Date.now(),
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
  const current = new Map<string, PrevVehicle>();
  for (const v of sample.vehicles) {
    const p = prev.prevById.get(v.vehicleId);
    const properties: LiveVehicleProperties = {
      vehicleId: v.vehicleId,
      ...(v.vehicleType === undefined ? {} : { vehicleType: v.vehicleType }),
      speedMps: v.speedMps,
      headingDeg: v.headingDeg,
      ...(p === undefined ? {} : { prevLon: p.lon, prevLat: p.lat, prevHeadingDeg: p.headingDeg }),
    };
    byId.set(v.vehicleId, {
      type: 'Feature',
      id: v.vehicleId,
      geometry: { type: 'Point', coordinates: [v.position[0], v.position[1]] },
      properties,
    });
    current.set(v.vehicleId, { lon: v.position[0], lat: v.position[1], headingDeg: v.headingDeg });
  }
  const features = [...byId.values()];
  const lastAt = prev.value.sampleReceivedAtMs;
  return {
    runId: prev.runId,
    sequence: seq,
    prevById: current,
    value: {
      points: { type: 'FeatureCollection', features },
      vehicleCount: features.length,
      lastSampleSimTime: sample.simTimeSeconds,
      isLive,
      sampleReceivedAtMs: nowMs,
      sampleIntervalMs: lastAt === null ? DEFAULT_SAMPLE_INTERVAL_MS : Math.max(1, nowMs - lastAt),
    },
  };
}
