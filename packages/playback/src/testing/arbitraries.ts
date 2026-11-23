// fast-check arbitraries for Playback_Core (task 11.1), exported through
// `@simtj/playback/testing`. Shared shapes come from `@simtj/contracts/testing`
// where it provides them (`runIdArbitrary`, `telemetrySampleArbitrary`,
// `trajectoryChunkArbitrary`, `sumoIdArbitrary`); the rest are Playback_Core
// shapes that exist only here. Every generator stays inside Contract_Constants
// bounds (at most 50 vehicles and 400 frames per chunk).
//
// Boxes inside the service region come from the shared `bboxWgs84Arbitrary`
// in `@simtj/contracts/testing`.
import fc from 'fast-check';
import {
  RENDERED_VEHICLE_TYPES,
  SERVICE_REGION_BBOX_WGS84,
  type RunStatus,
} from '@simtj/contracts';
import { runIdArbitrary, telemetrySampleArbitrary } from '@simtj/contracts/testing';
import type { CameraView } from '../camera.js';
import type { CameraOp, FollowTargetState, RigLimits } from '../camera-rig.js';
import type { EdgeMetricRow, RoadEdge } from '../focus-targets.js';
import { PLAYBACK_SPEEDS } from '../constants.js';
import { normalizeHeading, type DecodedChunk, type DecodedTrack } from '../decoder.js';
import type { ChunkKnowledge, ChunkRange } from '../chunk-plan.js';
import type { ColorRamp } from '../congestion-ramp.js';
import type { LiveEvent, LiveRunState } from '../live-feed.js';
import { buildTrackWindow, type TrackWindow } from '../track-window.js';
import type { VehicleState } from '../interpolator.js';
import type { ReplaySwitchState } from '../view-switch.js';

const [MIN_LON, MIN_LAT, MAX_LON, MAX_LAT] = SERVICE_REGION_BBOX_WGS84;

export const arbLon = fc.double({
  min: MIN_LON,
  max: MAX_LON,
  noNaN: true,
  noDefaultInfinity: true,
});
export const arbLat = fc.double({
  min: MIN_LAT,
  max: MAX_LAT,
  noNaN: true,
  noDefaultInfinity: true,
});
export const arbHeading = fc.double({ min: 0, max: 359.999, noNaN: true, noDefaultInfinity: true });

/** Headings outside [0, 360), for the decoder pre-pass and shortest-arc tests. */
export const arbHeadingAnyTurn = fc.double({
  min: -3600,
  max: 3600,
  noNaN: true,
  noDefaultInfinity: true,
});

/** Rendered vehicle types plus unknown types that match `^[a-z][a-z0-9_]{0,31}$`. */
export const arbVehicleTypes: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom<string>(...RENDERED_VEHICLE_TYPES),
  fc.stringMatching(/^[a-z][a-z0-9_]{0,31}$/),
);

const arbSampleInterval = fc.constantFrom(0.25, 0.5, 1, 2, 2.5);

interface TrackSpec {
  vehicleType: string;
  startFrame: number;
  frameLength: number;
  lon: number;
  lat: number;
  dLon: number;
  dLat: number;
  heading0: number;
  dHeading: number;
}

const arbTrackSpec: fc.Arbitrary<TrackSpec> = fc.record({
  vehicleType: arbVehicleTypes,
  startFrame: fc.nat({ max: 31 }),
  frameLength: fc.integer({ min: 1, max: 32 }),
  lon: arbLon,
  lat: arbLat,
  dLon: fc.double({ min: -0.0005, max: 0.0005, noNaN: true, noDefaultInfinity: true }),
  dLat: fc.double({ min: -0.0005, max: 0.0005, noNaN: true, noDefaultInfinity: true }),
  heading0: arbHeading,
  dHeading: fc.double({ min: -200, max: 200, noNaN: true, noDefaultInfinity: true }),
});

const clampTo = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * Contiguous decoded chunks (indexes `first..first+n-1`, each ending where the next
 * starts) with fractional sample intervals and vehicles entering and leaving.
 */
export const arbDecodedChunks: fc.Arbitrary<DecodedChunk[]> = fc
  .record({
    runId: runIdArbitrary,
    interval: arbSampleInterval,
    framesPerChunk: fc.integer({ min: 2, max: 8 }),
    chunkCount: fc.integer({ min: 1, max: 4 }),
    firstIndex: fc.integer({ min: 1, max: 50 }),
    specs: fc.array(arbTrackSpec, { minLength: 1, maxLength: 8 }),
  })
  .map(({ runId, interval, framesPerChunk, chunkCount, firstIndex, specs }) => {
    const totalFrames = framesPerChunk * chunkCount;
    const chunks: DecodedChunk[] = [];
    for (let c = 0; c < chunkCount; c += 1) {
      const tracks: DecodedTrack[] = [];
      specs.forEach((spec, v) => {
        const frames: number[] = [];
        const last = Math.min(totalFrames, spec.startFrame + spec.frameLength);
        for (
          let g = Math.max(spec.startFrame, c * framesPerChunk);
          g < Math.min(last, (c + 1) * framesPerChunk);
          g += 1
        ) {
          frames.push(g);
        }
        if (frames.length === 0) return;
        tracks.push({
          vehicleId: `veh${String(v)}`,
          vehicleType: spec.vehicleType,
          times: Float64Array.from(frames, (g) => g * interval),
          lon: Float64Array.from(frames, (g) =>
            clampTo(spec.lon + g * spec.dLon, MIN_LON, MAX_LON),
          ),
          lat: Float64Array.from(frames, (g) =>
            clampTo(spec.lat + g * spec.dLat, MIN_LAT, MAX_LAT),
          ),
          speedMps: Float64Array.from(frames, () => 5),
          headingDeg: Float64Array.from(frames, (g) =>
            normalizeHeading(spec.heading0 + g * spec.dHeading),
          ),
        });
      });
      chunks.push({
        runId,
        chunkIndex: firstIndex + c,
        startSimTimeSeconds: c * framesPerChunk * interval,
        endSimTimeSeconds: (c + 1) * framesPerChunk * interval,
        sampleIntervalSeconds: interval,
        frameCount: tracks.reduce((n, t) => n + t.times.length, 0),
        tracks,
      });
    }
    return chunks;
  });

/** Single decoded chunk. */
export const arbDecodedChunk: fc.Arbitrary<DecodedChunk> = arbDecodedChunks.map(
  (chunks) => chunks[0] as DecodedChunk,
);

/** A track window built from contiguous chunks. */
export const arbTrackWindow: fc.Arbitrary<TrackWindow> = arbDecodedChunks.map((chunks) =>
  buildTrackWindow(chunks),
);

// --- Simulation_Clock ---------------------------------------------------------

export type ClockOp =
  | { op: 'play' }
  | { op: 'pause' }
  | { op: 'seek'; value: number }
  | { op: 'setSpeed'; value: number }
  | { op: 'step'; direction: 1 | -1 }
  | { op: 'advance'; value: number }
  | { op: 'setBlocked'; value: boolean }
  | { op: 'setLoop'; value: boolean };

const arbWeirdNumber = fc.oneof(
  fc.constant(Number.NaN),
  fc.constant(Number.POSITIVE_INFINITY),
  fc.constant(Number.NEGATIVE_INFINITY),
  fc.constant(-0),
);

function buildClockOps(includeLoop: boolean): fc.Arbitrary<ClockOp[]> {
  return fc.array(
    fc.oneof(
      { weight: 2, arbitrary: fc.constant<ClockOp>({ op: 'play' }) },
      { weight: 1, arbitrary: fc.constant<ClockOp>({ op: 'pause' }) },
      {
        weight: 2,
        arbitrary: fc
          .oneof(fc.double({ min: -50, max: 400, noNaN: true }), arbWeirdNumber)
          .map((value): ClockOp => ({ op: 'seek', value })),
      },
      {
        weight: 2,
        arbitrary: fc
          .oneof(
            fc.constantFrom<number>(...PLAYBACK_SPEEDS),
            fc.double({ min: -4, max: 40 }),
            arbWeirdNumber,
          )
          .map((value): ClockOp => ({ op: 'setSpeed', value })),
      },
      {
        weight: 2,
        arbitrary: fc
          .constantFrom<1 | -1>(1, -1)
          .map((direction): ClockOp => ({ op: 'step', direction })),
      },
      {
        weight: 6,
        arbitrary: fc
          .oneof(
            fc.double({ min: 0, max: 0.5, noNaN: true }),
            fc.double({ min: -1, max: 5 }),
            arbWeirdNumber,
          )
          .map((value): ClockOp => ({ op: 'advance', value })),
      },
      { weight: 1, arbitrary: fc.boolean().map((value): ClockOp => ({ op: 'setBlocked', value })) },
      ...(includeLoop
        ? [
            {
              weight: 2,
              arbitrary: fc.boolean().map((value): ClockOp => ({ op: 'setLoop', value })),
            },
          ]
        : []),
    ),
    { maxLength: 200 },
  );
}

/** Up to 200 clock calls, including non-finite arguments and invalid speeds. Never `setLoop`. */
export const arbClockOps: fc.Arbitrary<ClockOp[]> = buildClockOps(false);

/** As `arbClockOps`, with `setLoop` calls mixed in (Requirement 18, Property 21). */
export const arbClockOpsWithLoop: fc.Arbitrary<ClockOp[]> = buildClockOps(true);

/** Ascending frame timestamps in milliseconds, each gap at most `maxGapMs`. */
export function arbFrameTimestamps(maxGapMs = 250): fc.Arbitrary<number[]> {
  return fc
    .tuple(
      fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true }),
      fc.array(fc.double({ min: 0.001, max: maxGapMs, noNaN: true, noDefaultInfinity: true }), {
        minLength: 1,
        maxLength: 100,
      }),
    )
    .map(([start, gaps]) => {
      const out = [start];
      for (const g of gaps) out.push((out[out.length - 1] as number) + g);
      return out;
    });
}

// --- Chunk planner ---------------------------------------------------------------

export interface ChunkLayout {
  knowledge: ChunkKnowledge;
  t: number;
  seekTarget: number | undefined;
  /** The full, true layout, for tests that simulate loading. */
  ranges: ChunkRange[];
}

/** 1 to 40 contiguous chunks with any subset of known ranges. */
export const arbChunkLayout: fc.Arbitrary<ChunkLayout> = fc
  .record({
    spans: fc.array(fc.integer({ min: 5, max: 120 }), { minLength: 1, maxLength: 40 }),
    knownMask: fc.array(fc.boolean(), { minLength: 40, maxLength: 40 }),
    tFraction: fc.double({ min: 0, max: 1, noNaN: true }),
    seekFraction: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined }),
  })
  .map(({ spans, knownMask, tFraction, seekFraction }) => {
    const ranges: ChunkRange[] = [];
    let cursor = 0;
    spans.forEach((span, i) => {
      ranges.push({
        chunkIndex: i + 1,
        startSimTimeSeconds: cursor,
        endSimTimeSeconds: cursor + span,
      });
      cursor += span;
    });
    const known = new Map<number, ChunkRange>();
    const lastFrameTime = new Map<number, number>();
    ranges.forEach((r, i) => {
      if (knownMask[i] === true) {
        known.set(r.chunkIndex, r);
        lastFrameTime.set(r.chunkIndex, r.endSimTimeSeconds - 1);
      }
    });
    return {
      knowledge: { chunkCount: ranges.length, durationSeconds: cursor, known, lastFrameTime },
      t: Math.min(cursor, tFraction * cursor),
      seekTarget: seekFraction === undefined ? undefined : Math.min(cursor, seekFraction * cursor),
      ranges,
    };
  });

// --- Congestion ramp -------------------------------------------------------------

const arbHexColor = fc
  .tuple(fc.nat({ max: 255 }), fc.nat({ max: 255 }), fc.nat({ max: 255 }))
  .map(
    ([r, g, b]) =>
      `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0').toUpperCase()).join('')}` as const,
  );

/** 2 to 8 levels with strictly increasing finite lower bounds, random hex colors and opacities in (0, 1). */
export const arbColorRamp: fc.Arbitrary<ColorRamp> = fc
  .tuple(
    fc.uniqueArray(fc.integer({ min: -1000, max: 1000 }), { minLength: 2, maxLength: 8 }),
    fc.array(arbHexColor, { minLength: 8, maxLength: 8 }),
    fc.array(fc.double({ min: 0.05, max: 0.95, noNaN: true, noDefaultInfinity: true }), {
      minLength: 8,
      maxLength: 8,
    }),
  )
  .map(([values, colors, opacities]) => ({
    metric: 'occupancyPercent',
    levels: [...values]
      .sort((a, b) => a - b)
      .map((from, i) => ({
        id: `level-${String(i)}`,
        from,
        color: colors[i] as `#${string}`,
        opacity: opacities[i] as number,
      })),
    noDataColor: '#9E9E9E' as const,
    noDataOpacity: 0.25,
  }));
// --- Camera ----------------------------------------------------------------------

/** A camera view with its center inside the service region. */
export const arbCameraView: fc.Arbitrary<CameraView> = fc.record({
  center: fc.tuple(arbLon, arbLat),
  zoom: fc.double({ min: 0, max: 22, noNaN: true, noDefaultInfinity: true }),
  bearing: fc.double({ min: -180, max: 360, noNaN: true, noDefaultInfinity: true }),
  pitch: fc.double({ min: 0, max: 85, noNaN: true, noDefaultInfinity: true }),
});

// --- Frame times -----------------------------------------------------------------

/** Ascending frame timestamps (ms) with a constant-ish frame step, 1 to 400 frames. */
export const arbFrameTimeWindow: fc.Arbitrary<number[]> = fc
  .record({
    start: fc.integer({ min: 0, max: 1_000_000 }),
    steps: fc.array(fc.integer({ min: 4, max: 200 }), { minLength: 0, maxLength: 400 }),
  })
  .map(({ start, steps }) => {
    const out = [start];
    for (const s of steps) out.push((out[out.length - 1] as number) + s);
    return out;
  });

// --- Live feed -------------------------------------------------------------------

const arbWho = fc.constantFrom<keyof LiveRunIds>('active', 'other', 'fresh');

export type LiveStep = { kind: 'event'; event: LiveEvent } | { kind: 'advance'; ms: number };

const RUN_STATUS_VALUES: readonly RunStatus[] = [
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'PREPARING',
  'RUNNING',
  'FINALIZING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
];

/** Run ids a live event can carry: the active run, another run, or a fresh one. */
export interface LiveRunIds {
  active: string;
  other: string;
  fresh: string;
}

/**
 * Sequences of samples, `replayReady`, `runState` snapshots (active, other and fresh
 * run ids, and `null`) and clock advances of 0 to 15,000 ms. `nowMs` of each event
 * is the running total of the advances.
 */
export const arbLiveEventSequence: fc.Arbitrary<{ ids: LiveRunIds; steps: LiveStep[] }> = fc
  .record({
    ids: fc
      .uniqueArray(runIdArbitrary, { minLength: 3, maxLength: 3 })
      .map(([active, other, fresh]) => ({
        active: active as string,
        other: other as string,
        fresh: fresh as string,
      })),
    raw: fc.array(
      fc.oneof(
        fc.record({
          k: fc.constant('sample' as const),
          who: arbWho,
          sample: telemetrySampleArbitrary.map((t) => ({ ...t, part: 1, partCount: 1 })),
        }),
        fc.record({
          k: fc.constant('replayReady' as const),
          who: arbWho,
        }),
        fc.record({
          k: fc.constant('runState' as const),
          who: arbWho,
          status: fc.option(fc.constantFrom<RunStatus>(...RUN_STATUS_VALUES), { nil: null }),
        }),
        fc.record({ k: fc.constant('nullState' as const) }),
        fc.record({ k: fc.constant('advance' as const), ms: fc.integer({ min: 0, max: 15_000 }) }),
      ),
      { maxLength: 40 },
    ),
  })
  .map(({ ids, raw }) => {
    let atMs = 0;
    const steps: LiveStep[] = [];
    for (const r of raw) {
      if (r.k === 'advance') {
        atMs += r.ms;
        steps.push({ kind: 'advance', ms: r.ms });
      } else if (r.k === 'sample') {
        steps.push({
          kind: 'event',
          event: {
            kind: 'telemetrySample',
            runId: ids[r.who],
            atMs,
            sample: r.sample,
          },
        });
      } else if (r.k === 'replayReady') {
        steps.push({ kind: 'event', event: { kind: 'replayReady', runId: ids[r.who], atMs } });
      } else if (r.k === 'runState') {
        const state: LiveRunState = { runId: ids[r.who], status: r.status };
        steps.push({ kind: 'event', event: { kind: 'runState', state, atMs } });
      } else {
        steps.push({ kind: 'event', event: { kind: 'runState', state: null, atMs } });
      }
    }
    return { ids, steps };
  });

// --- Replay 2D ---------------------------------------------------------------------

/** 0 to 100 vehicle states with unique ids, any vehicle type and a normalized heading. */
export const arbVehicleStates: fc.Arbitrary<VehicleState[]> = fc
  .uniqueArray(fc.stringMatching(/^veh[0-9]{1,6}$/), { maxLength: 100 })
  .chain((ids) =>
    fc.tuple(
      ...ids.map((vehicleId, trackIndex) =>
        fc.record({
          vehicleId: fc.constant(vehicleId),
          vehicleType: arbVehicleTypes,
          lon: arbLon,
          lat: arbLat,
          headingDeg: arbHeading,
          trackIndex: fc.constant(trackIndex),
        }),
      ),
    ),
  );

/** A Replay_State for the view switch (Requirement 19), within Contract_Constants. */
export const arbReplaySwitchState: fc.Arbitrary<ReplaySwitchState> = fc.record({
  mode: fc.constantFrom<'2d' | '3d'>('2d', '3d'),
  timeTicks: fc.integer({ min: 0, max: 86_400 * 1_000_000 }),
  playIntent: fc.boolean(),
  speed: fc.constantFrom(...PLAYBACK_SPEEDS),
  loop: fc.boolean(),
  runId: fc.option(runIdArbitrary, { nil: null }),
  scenarioVersionId: fc.option(
    fc.integer({ min: 1, max: 999_999 }).map((n) => `v${String(n).padStart(6, '0')}`),
    { nil: null },
  ),
  selectedFeature: fc.option(
    fc.record({
      kind: fc.constantFrom<'edge' | 'junction'>('edge', 'junction'),
      id: fc.stringMatching(/^[A-Za-z0-9_:#-]{1,40}$/),
    }),
    { nil: null },
  ),
});

// --- Camera rig, follow and focus ------------------------------------------------

/** Pitch 0 to 70, a zoom range and a bounds box inside the service region. */
export const arbBbox: fc.Arbitrary<[number, number, number, number]> = fc
  .tuple(
    fc.double({ min: MIN_LON, max: MAX_LON - 0.01, noNaN: true, noDefaultInfinity: true }),
    fc.double({ min: MIN_LAT, max: MAX_LAT - 0.01, noNaN: true, noDefaultInfinity: true }),
    fc.double({ min: 0.001, max: 0.01, noNaN: true, noDefaultInfinity: true }),
    fc.double({ min: 0.001, max: 0.01, noNaN: true, noDefaultInfinity: true }),
  )
  .map(([lon, lat, w, h]) => [lon, lat, lon + w, lat + h]);

/** Pitch 0 to 70, a zoom range and a bounds box inside the service region. */
export const arbRigLimits: fc.Arbitrary<RigLimits> = fc
  .record({
    bounds: arbBbox,
    minZoom: fc.integer({ min: 0, max: 12 }),
    span: fc.integer({ min: 1, max: 10 }),
  })
  .map(({ bounds, minZoom, span }) => ({
    minZoom,
    maxZoom: minZoom + span,
    pitchMin: 0,
    pitchMax: 70,
    bounds,
  }));

/** A view with a center inside `limits.bounds` and zoom, pitch and bearing in range. */
export function arbViewWithin(limits: RigLimits): fc.Arbitrary<CameraView> {
  const [minLon, minLat, maxLon, maxLat] = limits.bounds;
  return fc.record({
    center: fc.tuple(
      fc.double({ min: minLon, max: maxLon, noNaN: true, noDefaultInfinity: true }),
      fc.double({ min: minLat, max: maxLat, noNaN: true, noDefaultInfinity: true }),
    ),
    zoom: fc.double({
      min: limits.minZoom,
      max: limits.maxZoom,
      noNaN: true,
      noDefaultInfinity: true,
    }),
    bearing: fc.double({ min: -180, max: 180, noNaN: true, noDefaultInfinity: true }),
    pitch: fc.double({
      min: limits.pitchMin,
      max: limits.pitchMax,
      noNaN: true,
      noDefaultInfinity: true,
    }),
  });
}

/** One keyboard or button camera operation. */
export const arbCameraOp: fc.Arbitrary<CameraOp> = fc.oneof(
  fc.record({
    kind: fc.constant('pan' as const),
    dxViewport: fc.double({ min: -1, max: 1, noNaN: true }),
    dyViewport: fc.double({ min: -1, max: 1, noNaN: true }),
  }),
  fc.record({
    kind: fc.constant('rotate' as const),
    degrees: fc.double({ min: -400, max: 400, noNaN: true }),
  }),
  fc.record({
    kind: fc.constant('tilt' as const),
    degrees: fc.double({ min: -100, max: 100, noNaN: true }),
  }),
  fc.record({
    kind: fc.constant('zoom' as const),
    delta: fc.double({ min: -5, max: 5, noNaN: true }),
  }),
  fc.constant<CameraOp>({ kind: 'reset' }),
);

/** Up to `maxLength` camera operations. */
export function arbCameraOps(maxLength = 50): fc.Arbitrary<CameraOp[]> {
  return fc.array(arbCameraOp, { maxLength });
}

/** A follow target whose position lies inside `bounds` (default: the service region). */
export function arbFollowTarget(bounds?: RigLimits['bounds']): fc.Arbitrary<FollowTargetState> {
  const [minLon, minLat, maxLon, maxLat] = bounds ?? SERVICE_REGION_BBOX_WGS84;
  return fc.record({
    position: fc.tuple(
      fc.double({ min: minLon, max: maxLon, noNaN: true, noDefaultInfinity: true }),
      fc.double({ min: minLat, max: maxLat, noNaN: true, noDefaultInfinity: true }),
    ),
    headingDeg: fc.double({ min: 0, max: 359.999, noNaN: true, noDefaultInfinity: true }),
    speedMps: fc.double({ min: 0, max: 40, noNaN: true, noDefaultInfinity: true }),
    groundHeightM: fc.double({ min: 0, max: 400, noNaN: true, noDefaultInfinity: true }),
  });
}

// --- Focus ranking -----------------------------------------------------------------

const CLUSTER_LON = -117.02;
const CLUSTER_LAT = 32.52;

/** Road edges with 2 to 4 vertices around the Zona Rio, unique ids `e0`, `e1`, ... */
export const arbRoadEdges: fc.Arbitrary<RoadEdge[]> = fc
  .array(
    fc.record({
      name: fc.option(fc.constantFrom('Avenida A', 'Calle B', 'Blvd C'), { nil: null }),
      coords: fc.array(
        fc.tuple(
          fc.double({
            min: CLUSTER_LON,
            max: CLUSTER_LON + 0.004,
            noNaN: true,
            noDefaultInfinity: true,
          }),
          fc.double({
            min: CLUSTER_LAT,
            max: CLUSTER_LAT + 0.004,
            noNaN: true,
            noDefaultInfinity: true,
          }),
        ),
        { minLength: 2, maxLength: 4 },
      ),
    }),
    { minLength: 1, maxLength: 12 },
  )
  .map((edges) => edges.map((e, i) => ({ id: `e${String(i)}`, name: e.name, coords: e.coords })));

export interface FocusInputs {
  edgeMetrics: EdgeMetricRow[] | null;
  roads: RoadEdge[];
  vehicles: VehicleState[];
  speeds: Map<string, number>;
}

function shuffleWith<T>(xs: readonly T[], keys: readonly number[]): T[] {
  return xs
    .map((x, i) => ({ x, k: keys[i % keys.length] ?? 0, i }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((e) => e.x);
}

/**
 * Edge rows, roads, vehicles with speeds (many stopped and close together so clusters
 * form), and a copy of the same inputs in another order.
 */
export const arbFocusInputs: fc.Arbitrary<{ inputs: FocusInputs; shuffled: FocusInputs }> = fc
  .record({
    roads: arbRoadEdges,
    rowSeed: fc.array(
      fc.record({
        meanSpeedMps: fc.integer({ min: 0, max: 8 }),
        occupancyPercent: fc.integer({ min: 0, max: 8 }),
        include: fc.boolean(),
      }),
      { minLength: 12, maxLength: 12 },
    ),
    withMetrics: fc.boolean(),
    extraGhost: fc.boolean(),
    vehicles: fc.array(
      fc.record({
        dEast: fc.integer({ min: 0, max: 12 }),
        dNorth: fc.integer({ min: 0, max: 12 }),
        speed: fc.constantFrom(0, 0, 0, 0.2, 3),
      }),
      { maxLength: 25 },
    ),
    keys: fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 1, maxLength: 40 }),
  })
  .map(({ roads, rowSeed, withMetrics, extraGhost, vehicles, keys }) => {
    const rows: EdgeMetricRow[] = [];
    roads.forEach((r, i) => {
      const seed = rowSeed[i] as (typeof rowSeed)[number];
      if (seed.include) {
        rows.push({
          edgeId: r.id,
          meanSpeedMps: seed.meanSpeedMps,
          meanWaitingTimeSeconds: 1,
          occupancyPercent: seed.occupancyPercent,
        });
      }
    });
    if (extraGhost) {
      rows.push({
        edgeId: 'ghost',
        meanSpeedMps: 0,
        meanWaitingTimeSeconds: 0,
        occupancyPercent: 100,
      });
    }
    const states: VehicleState[] = vehicles.map((v, i) => ({
      vehicleId: `veh${String(i).padStart(3, '0')}`,
      vehicleType: 'passenger',
      lon: CLUSTER_LON + (v.dEast * 6) / (111_320 * Math.cos((CLUSTER_LAT * Math.PI) / 180)),
      lat: CLUSTER_LAT + (v.dNorth * 6) / 111_320,
      headingDeg: 0,
      trackIndex: i,
    }));
    const speeds = new Map(
      states.map((s, i) => [s.vehicleId, (vehicles[i] as { speed: number }).speed]),
    );
    const edgeMetrics = withMetrics ? rows : null;
    const inputs: FocusInputs = { edgeMetrics, roads, vehicles: states, speeds };
    const shuffledSpeeds = new Map(shuffleWith([...speeds], keys));
    const shuffled: FocusInputs = {
      edgeMetrics: edgeMetrics === null ? null : shuffleWith(edgeMetrics, keys),
      roads: shuffleWith(roads, keys),
      vehicles: shuffleWith(states, keys),
      speeds: shuffledSpeeds,
    };
    return { inputs, shuffled };
  });

// --- Pedestrians -----------------------------------------------------------------

/** A run id (the pedestrian seed source). */
export const arbRunId: fc.Arbitrary<string> = runIdArbitrary;

/**
 * 1 to 200 straight or bent edges of about 5 to 2,000 m with unique ids, around the Zona Rio.
 * Each edge is a start point plus one to three legs of a few hundred metres.
 */
export const arbPedestrianEdges: fc.Arbitrary<{ id: string; coords: [number, number][] }[]> = fc
  .array(
    fc.record({
      lon: fc.double({ min: -117.04, max: -117.0, noNaN: true, noDefaultInfinity: true }),
      lat: fc.double({ min: 32.5, max: 32.54, noNaN: true, noDefaultInfinity: true }),
      legs: fc.array(
        fc.record({
          east: fc.double({ min: -700, max: 700, noNaN: true, noDefaultInfinity: true }),
          north: fc.double({ min: -700, max: 700, noNaN: true, noDefaultInfinity: true }),
        }),
        { minLength: 1, maxLength: 3 },
      ),
    }),
    { minLength: 1, maxLength: 200 },
  )
  .map((raw) =>
    raw.map((e, i) => {
      const coords: [number, number][] = [[e.lon, e.lat]];
      let lon = e.lon;
      let lat = e.lat;
      for (const leg of e.legs) {
        lon += leg.east / (111_320 * Math.cos((e.lat * Math.PI) / 180));
        lat += leg.north / 111_320;
        coords.push([lon, lat]);
      }
      return { id: `edge${String(i)}`, coords };
    }),
  );

const SIDEWALK_LINE_SOURCES = ['OSM_FOOTWAY', 'OSM_SIDEWALK_TAG', 'DERIVED_OFFSET'] as const;

/**
 * Zero to 200 sidewalk lines with unique ids: none (the A-34 fallback case) about a third of the
 * time, otherwise the same geometry family as `arbPedestrianEdges` with a source drawn per line.
 */
export interface ArbPedestrianSidewalk {
  id: string;
  coords: [number, number][];
  source: (typeof SIDEWALK_LINE_SOURCES)[number];
}
export const arbPedestrianSidewalks: fc.Arbitrary<ArbPedestrianSidewalk[]> = fc.oneof(
  { arbitrary: fc.constant<ArbPedestrianSidewalk[]>([]), weight: 1 },
  {
    arbitrary: fc
      .tuple(
        arbPedestrianEdges,
        fc.array(fc.constantFrom(...SIDEWALK_LINE_SOURCES), { minLength: 200, maxLength: 200 }),
      )
      .map(([edges, sources]) =>
        edges.map((e, i) => ({
          id: `sw:${e.id}:${i % 2 === 0 ? 'R' : 'L'}`,
          coords: e.coords,
          source: sources[i] as (typeof SIDEWALK_LINE_SOURCES)[number],
        })),
      ),
    weight: 2,
  },
);
