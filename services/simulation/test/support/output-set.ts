// Valid run output sets for the finalizer tests (Property 4, 5.3 to 5.8): a Run, its
// Run_Input_Manifest, and every object a finished run leaves under its Output_Prefix, with
// matching checksums and fingerprint. LABELLED FAKE: the content is synthetic and the
// manifest `sumoVersion` ends in `-fake`; nothing here came from a SUMO execution.
import { gzipSync } from 'node:zlib';
import {
  D02_METRICS,
  VEHICLE_CLASSES,
  computeRunFingerprint,
  parseContract,
  runMetricsKey,
  networkGeometryKey,
  runOutputKey,
  runResultManifestKey,
  runTrajectoryKey,
  signalStateChunkKey,
  sha256Hex,
  type ResultManifest,
  type Run,
  type RunInputManifest,
} from '@simtj/contracts';
import fc from 'fast-check';
import { bytesReader, type ObjectReader } from '../../src/finalize/verify.js';
import { createdRun } from '../fakes.js';

const encoder = new TextEncoder();
export const FAKE_SUMO_VERSION = '1.20.0-fake';
export const OUTPUT_RUN_ID = 'run-outputset01';
export const OUTPUT_PROJECT_ID = 'prj-tijuana';

/** How one signal chunk's checksum entry relates to its object. */
export type SignalChecksumMode = 'ok' | 'missing' | 'wrong';

/** Signal chunks for an output set (3d-sumo-scene Requirement 7). LABELLED FAKE content. */
export interface SignalSpec {
  /** One chunk per window, `chunkIndex` = position + 1. Windows may be ill-ordered on purpose. */
  readonly windows: readonly { readonly start: number; readonly end: number }[];
  /** Every chunk holds one Signal_Change_List for each of these traffic lights. */
  readonly tlsIds: readonly string[];
  /** Per chunk; defaults to `ok`. `missing` drops the entry, `wrong` records another checksum. */
  readonly checksums?: readonly SignalChecksumMode[];
  /** The second chunk reuses the first chunk's key (a duplicated key). */
  readonly duplicateKey?: boolean;
  /**
   * Writes a `network-geometry.json` of the run's network revision with these `tlsId`s as
   * signalized junctions, and records the `network` input under its canonical area key.
   */
  readonly geometryTlsIds?: readonly string[];
  /** `inputSummary.signalizedJunctionCount`; omitted when `undefined`. */
  readonly junctionCount?: number;
  /** Lets a deliberately invalid manifest through (the caller never reads `set.manifest`). */
  readonly allowInvalid?: boolean;
}

export const SIGNAL_AREA_ID = 'area-zonario01';

export interface OutputSetSpec {
  readonly seed: number;
  readonly durationSeconds: number;
  readonly chunkCount: number;
  /** Names of the extra outputs (`stats.xml`, ...) and one body byte per name. */
  readonly extras: readonly { readonly name: string; readonly body: string }[];
  readonly metricValues: readonly number[];
  readonly configSeed: number;
  readonly interventionsSeed: number;
  readonly sumoVersion?: string;
  readonly unroutable: boolean;
  /** Adds `trajectoryChunks` (contiguous windows inside the run) to the manifest. */
  readonly trajectoryChunks?: boolean;
  /** Adds `outputs/edge-metrics.json` (an EdgeMetrics of the run's network) and `edgeMetricsKey`. */
  readonly edgeMetrics?: boolean;
  /** Signal chunks; absent leaves the signal manifest fields out (an older run). */
  readonly signals?: SignalSpec;
  /** Defaults to `OUTPUT_RUN_ID` / `OUTPUT_PROJECT_ID`. */
  readonly runId?: string;
  readonly projectId?: string;
}

export interface OutputSet {
  readonly run: Run;
  readonly input: RunInputManifest;
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly manifest: ResultManifest;
  readonly manifestKey: string;
  readonly manifestChecksum: string;
  /** Every key under the prefix, the manifest included, in a stable order. */
  readonly keys: readonly string[];
}

const checksum = (bytes: Uint8Array): string => `sha256:${sha256Hex(bytes)}`;
const hex64 = (n: number): string => `sha256:${(n % 16).toString(16).repeat(64)}`;
const json = (value: unknown): Uint8Array => encoder.encode(JSON.stringify(value));

function chunkDocument(runId: string, index: number): unknown {
  const start = (index - 1) * 60;
  return {
    schemaVersion: '1.0.0',
    runId,
    chunkIndex: index,
    startSimTimeSeconds: start,
    endSimTimeSeconds: start + 60,
    sampleIntervalSeconds: 1,
    vehicles: [
      {
        vehicleId: `veh-${String(index)}`,
        vehicleType: 'passenger',
        frames: [
          [start, -117.03, 32.52, 10, 90],
          [start + 1, -117.0299, 32.5201, 10.5, 91.2],
        ],
      },
    ],
  };
}

function signalChunkDocument(
  run: Run,
  index: number,
  window: { readonly start: number; readonly end: number },
  tlsIds: readonly string[],
): unknown {
  return {
    schemaVersion: '1.0.0',
    runId: run.runId,
    networkRevisionId: run.networkRevisionId,
    chunkIndex: index,
    startSeconds: window.start,
    endSeconds: window.end,
    signals: tlsIds.map((tlsId) => ({
      tlsId,
      linkCount: 2,
      initial: 'Gr',
      changes: [{ t: window.start + 1, state: 'rG' }],
    })),
  };
}

export function buildOutputSet(spec: OutputSetSpec): OutputSet {
  const run = createdRun(spec.runId ?? OUTPUT_RUN_ID, {
    projectId: spec.projectId ?? OUTPUT_PROJECT_ID,
    status: 'FINALIZING',
    seed: spec.seed,
    durationSeconds: spec.durationSeconds,
  });
  const ref = { projectId: run.projectId, runId: run.runId };
  const manifestKey = runResultManifestKey(ref);
  const prefix = manifestKey.slice(0, manifestKey.length - 'manifest.json'.length);
  const files = new Map<string, Uint8Array>();

  const metricsKey = runMetricsKey(ref);
  const metrics: Record<string, unknown> = { schemaVersion: '1.0.0', runId: run.runId };
  D02_METRICS.forEach((name, i) => {
    metrics[name] = spec.metricValues[i % spec.metricValues.length] ?? 0;
  });
  files.set(metricsKey, json(metrics));

  const trajectoryKeys: string[] = [];
  for (let index = 1; index <= spec.chunkCount; index++) {
    const key = runTrajectoryKey({ ...ref, chunkIndex: index });
    trajectoryKeys.push(key);
    files.set(key, gzipSync(json(chunkDocument(run.runId, index)), { level: 6 }));
  }

  const idMapKey = runOutputKey({ ...ref, name: 'candidate-id-map.json' });
  files.set(
    idMapKey,
    json({
      schemaVersion: '1.0.0',
      runId: run.runId,
      networkRevisionId: run.networkRevisionId,
      scenarioVersionId: run.scenarioVersionId,
      changes: [],
    }),
  );
  const signalKeys: string[] = [];
  const signalChecksumModes: SignalChecksumMode[] = [];
  if (spec.signals !== undefined) {
    spec.signals.windows.forEach((window, k) => {
      const key = signalStateChunkKey({ ...ref, chunkIndex: k + 1 });
      const body = gzipSync(
        json(signalChunkDocument(run, k + 1, window, spec.signals?.tlsIds ?? [])),
        { level: 6 },
      );
      files.set(key, body);
      signalKeys.push(
        spec.signals?.duplicateKey === true && k === 1 ? (signalKeys[0] as string) : key,
      );
      signalChecksumModes.push(spec.signals?.checksums?.[k] ?? 'ok');
    });
  }
  let edgeMetricsKey: string | undefined;
  if (spec.edgeMetrics === true) {
    edgeMetricsKey = runOutputKey({ ...ref, name: 'edge-metrics.json' });
    files.set(
      edgeMetricsKey,
      json({
        schemaVersion: '1.0.0',
        networkRevisionId: run.networkRevisionId,
        items: [
          {
            edgeId: 'edge-1',
            meanSpeedMps: 8.5,
            meanWaitingTimeSeconds: 1.25,
            occupancyPercent: 3,
          },
          { edgeId: 'edge-2', meanSpeedMps: 0, meanWaitingTimeSeconds: 0, occupancyPercent: 0 },
        ],
      }),
    );
  }
  let unroutableTripsKey: string | undefined;
  if (spec.unroutable) {
    unroutableTripsKey = runOutputKey({ ...ref, name: 'unroutable-trips.json' });
    files.set(
      unroutableTripsKey,
      json({ schemaVersion: '1.0.0', runId: run.runId, unroutableTripIds: ['trip-1'] }),
    );
  }
  for (const extra of spec.extras) {
    files.set(runOutputKey({ ...ref, name: extra.name }), encoder.encode(extra.body));
  }

  const networkKey =
    spec.signals?.geometryTlsIds === undefined
      ? undefined
      : `projects/${run.projectId}/areas/${SIGNAL_AREA_ID}/revisions/${run.networkRevisionId}/network.net.xml`;
  const input = parseContract('RunInputManifest', {
    schemaVersion: '1.0.0',
    runId: run.runId,
    projectId: run.projectId,
    scenarioId: run.scenarioId,
    scenarioVersionId: run.scenarioVersionId,
    networkRevisionId: run.networkRevisionId,
    demandRevisionId: run.demandRevisionId,
    interventionsChecksum: hex64(spec.interventionsSeed),
    seed: run.seed,
    durationSeconds: run.durationSeconds,
    maxRuntimeSeconds: 3000,
    maxUnroutableFraction: '0.02',
    telemetry: false,
    outputPrefix: prefix,
    correlationId: run.correlationId,
    createdAt: run.createdAt,
    artifacts: (
      [
        'network',
        'networkManifest',
        'roads',
        'patchSet',
        'demandManifest',
        'vtypes',
        'routes',
      ] as const
    ).map((role, i) => ({
      role,
      s3Key:
        role === 'network' && networkKey !== undefined
          ? networkKey
          : `projects/${run.projectId}/inputs/${role}`,
      checksum: hex64(i),
    })),
  });
  if (!input.ok) throw new Error('test run input manifest is invalid');

  const sumoVersion = spec.sumoVersion ?? FAKE_SUMO_VERSION;
  const sumoConfigChecksum = hex64(spec.configSeed);
  const counts = (n: number): Record<string, number> => ({
    requestedTrips: n,
    routedTrips: n,
    unroutableTrips: 0,
  });
  const byVehicleClass: Record<string, Record<string, number>> = {};
  for (const vehicleClass of VEHICLE_CLASSES) byVehicleClass[vehicleClass] = counts(0);
  const manifestDocument = {
    schemaVersion: '1.0.0',
    runId: run.runId,
    status: 'SUCCEEDED',
    sumoVersion,
    scenarioVersionId: run.scenarioVersionId,
    networkRevisionId: run.networkRevisionId,
    demandRevisionId: run.demandRevisionId,
    seed: run.seed,
    durationSeconds: run.durationSeconds,
    runFingerprint: computeRunFingerprint({
      networkRevisionId: run.networkRevisionId,
      scenarioVersionId: run.scenarioVersionId,
      interventionsChecksum: input.value.interventionsChecksum,
      demandRevisionId: run.demandRevisionId,
      sumoVersion,
      seed: run.seed,
      durationSeconds: run.durationSeconds,
      sumoConfigChecksum,
    }),
    correlationId: run.correlationId,
    labels: ['SIMULATED', 'SYNTHETIC_DEMAND'],
    metricsKey,
    trajectoryKeys,
    artifactChecksums: [...files.entries()].flatMap(([s3Key, body]) => {
      const k = signalKeys.indexOf(s3Key);
      const mode = k < 0 ? 'ok' : (signalChecksumModes[k] ?? 'ok');
      if (mode === 'missing') return [];
      return [{ s3Key, checksum: mode === 'wrong' ? hex64(spec.configSeed + 1) : checksum(body) }];
    }),
    sumoConfigChecksum,
    routability: { ...counts(0), byVehicleClass },
    teleportCount: 0,
    vehicleCounts: { inserted: 0, arrived: 0, running: 0, waiting: 0, arrivedTransitBuses: 0 },
    stageTimings: {
      patchApplySeconds: 1,
      rerouteSeconds: 1,
      simulationSeconds: 1,
      uploadSeconds: 1,
    },
    candidateIdMapKey: idMapKey,
    ...(edgeMetricsKey === undefined ? {} : { edgeMetricsKey }),
    ...(spec.trajectoryChunks === true
      ? {
          trajectoryChunks: trajectoryKeys.map((_key, k) => {
            const width = Math.floor(run.durationSeconds / spec.chunkCount);
            return {
              chunkIndex: k + 1,
              startSimTimeSeconds: k * width,
              endSimTimeSeconds: (k + 1) * width,
            };
          }),
        }
      : {}),
    ...(unroutableTripsKey === undefined ? {} : { unroutableTripsKey }),
    ...(spec.signals === undefined
      ? {}
      : {
          signalStateKeys: signalKeys,
          signalStateChunks: spec.signals.windows.map((window, k) => ({
            chunkIndex: k + 1,
            startSeconds: window.start,
            endSeconds: window.end,
          })),
          ...(spec.signals.junctionCount === undefined
            ? {}
            : {
                inputSummary: {
                  transitRouteCount: 0,
                  signalizedJunctionCount: spec.signals.junctionCount,
                },
              }),
        }),
  };
  const parsed = parseContract('ResultManifest', manifestDocument);
  if (!parsed.ok && spec.signals?.allowInvalid !== true) {
    throw new Error('test result manifest is invalid');
  }
  if (spec.signals?.geometryTlsIds !== undefined) {
    files.set(
      networkGeometryKey({
        projectId: run.projectId,
        areaId: SIGNAL_AREA_ID,
        networkRevisionId: run.networkRevisionId,
      }),
      json({
        networkRevisionId: run.networkRevisionId,
        junctions: spec.signals.geometryTlsIds.map((tlsId) => ({ junctionId: tlsId, tlsId })),
        connections: [],
      }),
    );
  }
  const manifestBytes = json(manifestDocument);
  files.set(manifestKey, manifestBytes);
  return {
    run,
    input: input.value,
    files,
    manifest: parsed.ok ? parsed.value : (manifestDocument as unknown as ResultManifest),
    manifestKey,
    manifestChecksum: checksum(manifestBytes),
    keys: [...files.keys()],
  };
}

/** An `ObjectReader` over a map; `null` for an absent key. */
export function mapReader(files: ReadonlyMap<string, Uint8Array>): ObjectReader {
  return bytesReader(files);
}

const extraName = fc.constantFrom('stats.xml', 'run.sumocfg', 'tls.add.xml', 'transit.add.xml');

/** Bounded generator of valid output sets (lengths and counts are small by design). */
const baseOutputSetSpecArb: fc.Arbitrary<OutputSetSpec> = fc.record({
  seed: fc.integer({ min: 0, max: 1_000_000 }),
  durationSeconds: fc.integer({ min: 60, max: 3600 }),
  chunkCount: fc.integer({ min: 1, max: 4 }),
  extras: fc
    .uniqueArray(extraName, { minLength: 0, maxLength: 3 })
    .chain((names) =>
      fc.tuple(
        ...names.map((name) => fc.string({ maxLength: 40 }).map((body) => ({ name, body }))),
      ),
    ),
  metricValues: fc.array(fc.double({ min: 0, max: 1e6, noNaN: true }), {
    minLength: 1,
    maxLength: 5,
  }),
  configSeed: fc.nat(15),
  interventionsSeed: fc.nat(15),
  unroutable: fc.boolean(),
  trajectoryChunks: fc.boolean(),
  edgeMetrics: fc.boolean(),
});

/** Splits `[0, durationSeconds]` into `count` contiguous windows. */
function evenWindows(
  durationSeconds: number,
  count: number,
): { readonly start: number; readonly end: number }[] {
  const width = Math.floor(durationSeconds / count);
  return Array.from({ length: count }, (_unused, k) => ({
    start: k * width,
    end: k === count - 1 ? durationSeconds : (k + 1) * width,
  }));
}

/**
 * `baseOutputSetSpecArb` plus, for some sets, 0 to 3 signal chunks (no geometry file, so every
 * object under the prefix is covered by the manifest and corruptible by Property 4).
 */
export const outputSetSpecArb: fc.Arbitrary<OutputSetSpec> = baseOutputSetSpecArb.chain((spec) =>
  fc.option(fc.integer({ min: 0, max: 3 }), { nil: undefined }).map((count) =>
    count === undefined
      ? spec
      : {
          ...spec,
          signals: {
            windows: count === 0 ? [] : evenWindows(spec.durationSeconds, count),
            tlsIds: count === 0 ? [] : ['tls-a', 'tls-b'],
            ...(count === 0 ? { junctionCount: 0 } : {}),
          },
        },
  ),
);
