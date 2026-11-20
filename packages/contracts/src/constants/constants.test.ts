import { describe, expect, it } from 'vitest';
import * as contracts from '../index.js';
import { VEHICLE_CLASSES } from '../demand/vehicle-class.js';
import {
  BOUNDS,
  MAX_COMPARISON_PARTICIPANTS,
  MAX_COMPARISON_RUNS,
  MAX_DELTAS,
  MAX_DISCLOSURES,
  MAX_EPOCH_SECONDS,
  MAX_MISMATCHES,
  MAX_OD_CELLS,
  MAX_ZONES,
  PROJECT_DELETION_RECORD_RETENTION_SECONDS,
} from './bounds.js';
import {
  DATA_LABELS,
  PRECOMPUTED,
  SIMULATED,
  SYNTHETIC_DEMAND,
  SYNTHETIC_DEMAND_LIMITATION,
} from './labels.js';
import { SERVICE_REGION_BBOX_WGS84 } from './service-region.js';

describe('derived constants equal their formulas', () => {
  it('MAX_OD_CELLS = MAX_ZONES² × VEHICLE_CLASSES.length', () => {
    expect(MAX_OD_CELLS).toBe(MAX_ZONES ** 2 * VEHICLE_CLASSES.length);
    expect(MAX_OD_CELLS).toBe(12_800);
  });

  it('MAX_DISCLOSURES = 2 × MAX_COMPARISON_RUNS', () => {
    expect(MAX_DISCLOSURES).toBe(2 * MAX_COMPARISON_RUNS);
    expect(MAX_DISCLOSURES).toBe(8);
  });

  it('MAX_COMPARISON_PARTICIPANTS = MAX_COMPARISON_RUNS + 1', () => {
    expect(MAX_COMPARISON_PARTICIPANTS).toBe(MAX_COMPARISON_RUNS + 1);
    expect(MAX_COMPARISON_PARTICIPANTS).toBe(5);
  });

  it('MAX_DELTAS and MAX_MISMATCHES = MAX_COMPARISON_RUNS × 5 D-02 metrics', () => {
    expect(MAX_DELTAS).toBe(MAX_COMPARISON_RUNS * 5);
    expect(MAX_MISMATCHES).toBe(MAX_COMPARISON_RUNS * 5);
    expect(MAX_DELTAS).toBe(20);
  });

  it('PROJECT_DELETION_RECORD_RETENTION_SECONDS is 30 days', () => {
    expect(PROJECT_DELETION_RECORD_RETENTION_SECONDS).toBe(30 * 86_400);
    expect(PROJECT_DELETION_RECORD_RETENTION_SECONDS).toBe(2_592_000);
  });

  it('MAX_EPOCH_SECONDS = epoch of 9999-12-31T23:59:59Z + retention', () => {
    const maxTimestampSeconds = Date.parse('9999-12-31T23:59:59Z') / 1_000;
    expect(MAX_EPOCH_SECONDS).toBe(maxTimestampSeconds + PROJECT_DELETION_RECORD_RETENTION_SECONDS);
    expect(MAX_EPOCH_SECONDS).toBe(253_404_892_799);
  });
});

describe('BOUNDS', () => {
  it('holds the requirement-fixed values', () => {
    expect(BOUNDS).toMatchObject({
      MAX_OPERATIONS_PER_PATCH_SET: 200,
      MAX_NAME_LENGTH: 120,
      MAX_MESSAGE_LENGTH: 500,
      MAX_RATIONALE_LENGTH: 2_000,
      MAX_NARRATIVE_LENGTH: 8_000,
      MAX_ASSUMPTIONS: 10,
      MAX_FIELD_ERRORS: 50,
      MAX_STOPS_PER_ROUTE: 100,
      MAX_CANDIDATES_PER_PROPOSAL: 5,
      MAX_COMPARISON_RUNS: 4,
      MAX_FINDINGS: 50,
      MAX_POLYGON_VERTICES: 1_000,
      MAX_SUMO_ID_LENGTH: 128,
      MAX_TELEMETRY_VEHICLES_PER_PART: 260,
      MAX_TELEMETRY_PARTS: 80,
      MAX_MQTT_PAYLOAD_BYTES: 131_072,
      MAX_FRAMES_PER_TRAJECTORY_CHUNK: 200_000,
      MAX_TRAJECTORY_KEYS: 9_999,
      MIN_SIGNAL_CYCLE_SECONDS: 30,
      MAX_SIGNAL_CYCLE_SECONDS: 300,
      MAX_COMPARISON_LIMITATIONS: 1,
      MAX_PLANNING_NOTE_LENGTH: 500,
      MAX_MEMBERS_PAGE: 100,
      MAX_EVALUATION_REPORTS_PAGE: 50,
      MAX_ZONES: 40,
      MAX_EDGES_PER_ZONE: 2_000,
      MAX_TRAFFIC_INPUTS: 200,
      MAX_VEHICLES_PER_HOUR_PER_CELL: 10_000,
      MAX_TIME_SLICES: 96,
      MAX_UNROUTABLE_TRIP_IDS: 1_000,
      MAX_SEED: 2_147_483_647,
      MAX_EVENT_SEQUENCE: 9_007_199_254_740_991,
      MAX_DELETED_COUNT: 9_007_199_254_740_991,
      MAX_ARTIFACT_BYTES: 5_497_558_138_880,
    });
  });

  it('names are UPPER_SNAKE_CASE, values finite numbers, each also a named export', () => {
    const exported = contracts as Record<string, unknown>;
    for (const [name, value] of Object.entries(BOUNDS)) {
      expect(name).toMatch(/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/);
      expect(Number.isFinite(value)).toBe(true);
      expect(exported[name]).toBe(value);
    }
  });

  it('is frozen', () => {
    expect(Object.isFrozen(BOUNDS)).toBe(true);
  });
});

describe('labels and service region', () => {
  it('labels hold their exact text', () => {
    expect(SIMULATED).toBe('SIMULATED');
    expect(SYNTHETIC_DEMAND).toBe('SYNTHETIC_DEMAND');
    expect(DATA_LABELS).toEqual(['SIMULATED', 'SYNTHETIC_DEMAND']);
    expect(PRECOMPUTED).toBe('PRECOMPUTED');
    expect(DATA_LABELS).not.toContain(PRECOMPUTED);
    expect(SYNTHETIC_DEMAND_LIMITATION).toBe(
      'Demand is synthetic: OD volumes are assumptions, not observed traffic. Do not infer measured city effects.',
    );
  });

  it('SERVICE_REGION_BBOX_WGS84 is [minLon, minLat, maxLon, maxLat] and excludes a lat/lon swap', () => {
    expect(SERVICE_REGION_BBOX_WGS84).toEqual([-117.13, 32.27, -116.55, 32.58]);
    const [minLon, minLat, maxLon, maxLat] = SERVICE_REGION_BBOX_WGS84;
    expect(minLon).toBeLessThan(maxLon);
    expect(minLat).toBeLessThan(maxLat);
    // Zona Río at about (-117.02, 32.53): inside; swapped it puts longitude at 32.53, outside.
    const [lon, lat] = [-117.02, 32.53];
    expect(lon >= minLon && lon <= maxLon && lat >= minLat && lat <= maxLat).toBe(true);
    expect(lat >= minLon && lat <= maxLon).toBe(false);
  });

  it('are exported from the package barrel', () => {
    expect(contracts.SYNTHETIC_DEMAND_LIMITATION).toBe(SYNTHETIC_DEMAND_LIMITATION);
    expect(contracts.SERVICE_REGION_BBOX_WGS84).toBe(SERVICE_REGION_BBOX_WGS84);
    expect(contracts.DATA_LABELS).toBe(DATA_LABELS);
  });
});
