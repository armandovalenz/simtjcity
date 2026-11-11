// Run_Snapshot, Demand_Snapshot and Input_Set generators for the comparison service,
// built on `@simtj/contracts/testing`. Every document is parsed through its contract
// before it is returned, so a generator bug fails loudly instead of feeding the engine
// an invalid snapshot. Comparability_Fields, `interventionsChecksum`, `scenarioId`,
// `scenarioVersionId` and `routability` are each drawn independently equal to the
// baseline or different; metric values are drawn from 0 to MAX_METRIC_VALUE with
// forced zeros at a 10% rate. No numRuns, seed or settings are set here.
import {
  demandRevisionManifestArbitrary,
  resultManifestArbitrary,
  runArbitrary,
  runIdArbitrary,
  runMetricsArbitrary,
  scenarioVersionArbitrary,
  sha256ChecksumArbitrary,
} from '@simtj/contracts/testing';
import {
  D02_METRICS,
  MAX_COMPARISON_RUNS,
  MAX_METRIC_VALUE,
  MAX_SEED,
  MIN_RUN_DURATION_SECONDS,
  demandManifestKey,
  parseContract,
  runMetricsKey,
  runResultManifestKey,
  type D02Metric,
} from '@simtj/contracts';
import fc from 'fast-check';
import type { DemandSnapshot, RunSnapshot } from '../engine/snapshots.js';

/** A metric value in [0, MAX_METRIC_VALUE] with forced zeros at a 10% rate. */
export const metricValueArbitrary: fc.Arbitrary<number> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(0) },
  {
    weight: 9,
    arbitrary: fc.double({ min: 0, max: MAX_METRIC_VALUE, noNaN: true, noDefaultInfinity: true }),
  },
);

/** Small-magnitude metric values: deltas stay exact enough for round-trip identities. */
export const smallMetricValueArbitrary: fc.Arbitrary<number> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(0) },
  { weight: 9, arbitrary: fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true }) },
);

export const metricsArbitrary: fc.Arbitrary<Record<D02Metric, number>> = fc
  .array(metricValueArbitrary, { minLength: D02_METRICS.length, maxLength: D02_METRICS.length })
  .map(
    (values) =>
      Object.fromEntries(D02_METRICS.map((m, i) => [m, values[i] ?? 0])) as Record<
        D02Metric,
        number
      >,
  );

type Raw = Record<string, unknown>;
const asRaw = (v: unknown): Raw => v as Raw;

/** The fields that define one run; the generators draw them baseline-equal or different. */
export interface RunFields {
  runId: string;
  projectId: string;
  scenarioId: string;
  scenarioVersionId: string;
  networkRevisionId: string;
  demandRevisionId: string;
  seed: number;
  durationSeconds: number;
  sumoVersion: string;
  interventionsChecksum: string;
  routability: unknown;
  metrics: Record<D02Metric, number>;
  runFingerprint: string;
  metricsChecksum: string;
}

const rawRunArbitrary = fc.tuple(
  runArbitrary,
  resultManifestArbitrary,
  scenarioVersionArbitrary,
  runMetricsArbitrary,
  sha256ChecksumArbitrary,
  sha256ChecksumArbitrary,
  metricsArbitrary,
);

/** Builds a contract-valid SUCCEEDED RunSnapshot from drawn raw documents and fields. */
export function buildSnapshot(
  raw: readonly [unknown, unknown, unknown, unknown],
  f: RunFields,
): RunSnapshot {
  const [rawRun, rawManifest, rawVersion, rawMetrics] = raw.map(asRaw) as [Raw, Raw, Raw, Raw];
  const metricsKey = runMetricsKey({ projectId: f.projectId, runId: f.runId });
  const trajectoryKey = `projects/${f.projectId}/runs/${f.runId}/outputs/trajectory-0.json`;
  const run: Raw = {
    ...rawRun,
    runId: f.runId,
    projectId: f.projectId,
    scenarioId: f.scenarioId,
    scenarioVersionId: f.scenarioVersionId,
    networkRevisionId: f.networkRevisionId,
    demandRevisionId: f.demandRevisionId,
    seed: f.seed,
    durationSeconds: f.durationSeconds,
    status: 'SUCCEEDED',
    resultManifestS3Key: runResultManifestKey({ projectId: f.projectId, runId: f.runId }),
    runFingerprint: f.runFingerprint,
  };
  delete run['failure'];
  delete run['resultManifestChecksum'];
  const manifest: Raw = {
    ...rawManifest,
    runId: f.runId,
    status: 'SUCCEEDED',
    sumoVersion: f.sumoVersion,
    scenarioVersionId: f.scenarioVersionId,
    networkRevisionId: f.networkRevisionId,
    demandRevisionId: f.demandRevisionId,
    seed: f.seed,
    durationSeconds: f.durationSeconds,
    runFingerprint: f.runFingerprint,
    routability: f.routability,
    metricsKey,
    trajectoryKeys: [trajectoryKey],
    artifactChecksums: [
      { s3Key: metricsKey, checksum: f.metricsChecksum },
      { s3Key: trajectoryKey, checksum: `sha256:${'0'.repeat(64)}` },
    ],
  };
  const versionId = f.scenarioVersionId;
  const version: Raw = {
    ...rawVersion,
    versionId,
    parentVersionId: versionId === 'v000001' ? null : 'v000001',
    scenarioId: f.scenarioId,
    projectId: f.projectId,
    networkRevisionId: f.networkRevisionId,
    demandRevisionId: f.demandRevisionId,
    interventionsChecksum: f.interventionsChecksum,
  };
  delete version['demandSwitch'];
  const metrics: Raw = { ...rawMetrics, runId: f.runId, ...f.metrics };
  const parsedRun = parseContract('Run', run);
  const parsedManifest = parseContract('ResultManifest', manifest);
  const parsedVersion = parseContract('ScenarioVersion', version);
  const parsedMetrics = parseContract('RunMetrics', metrics);
  if (!parsedRun.ok || !parsedManifest.ok || !parsedVersion.ok || !parsedMetrics.ok) {
    throw new Error(
      `snapshot arbitrary built an invalid document: ${JSON.stringify([
        parsedRun.ok ? null : parsedRun.issues,
        parsedManifest.ok ? null : parsedManifest.issues,
        parsedVersion.ok ? null : parsedVersion.issues,
        parsedMetrics.ok ? null : parsedMetrics.issues,
      ])}`,
    );
  }
  return {
    run: parsedRun.value,
    manifest: parsedManifest.value,
    metrics: parsedMetrics.value,
    metricsChecksum: f.metricsChecksum,
    version: parsedVersion.value,
  };
}

/** One independent "same as the baseline or different" draw per varying field. */
export interface DiffFlags {
  networkRevisionId: boolean;
  demandRevisionId: boolean;
  seed: boolean;
  durationSeconds: boolean;
  sumoVersion: boolean;
  interventionsChecksum: boolean;
  scenarioId: boolean;
  scenarioVersionId: boolean;
  routability: boolean;
}
export const diffFlagsArbitrary: fc.Arbitrary<DiffFlags> = fc.record({
  networkRevisionId: fc.boolean(),
  demandRevisionId: fc.boolean(),
  seed: fc.boolean(),
  durationSeconds: fc.boolean(),
  sumoVersion: fc.boolean(),
  interventionsChecksum: fc.boolean(),
  scenarioId: fc.boolean(),
  scenarioVersionId: fc.boolean(),
  routability: fc.boolean(),
});

/** Flags with every field equal to the baseline. */
export const NO_DIFF: DiffFlags = Object.freeze({
  networkRevisionId: false,
  demandRevisionId: false,
  seed: false,
  durationSeconds: false,
  sumoVersion: false,
  interventionsChecksum: false,
  scenarioId: false,
  scenarioVersionId: false,
  routability: false,
});

export interface ComparisonInput {
  baseline: RunSnapshot;
  candidates: RunSnapshot[];
  flags: DiffFlags[];
  /** One Demand_Snapshot per distinct demand revision among the runs. */
  demand: Map<string, DemandSnapshot>;
}

function fieldsOf(s: RunSnapshot): RunFields {
  return {
    runId: s.run.runId,
    projectId: s.run.projectId,
    scenarioId: s.run.scenarioId,
    scenarioVersionId: s.run.scenarioVersionId,
    networkRevisionId: s.run.networkRevisionId,
    demandRevisionId: s.run.demandRevisionId,
    seed: s.run.seed,
    durationSeconds: s.run.durationSeconds,
    sumoVersion: s.manifest.sumoVersion,
    interventionsChecksum: s.version.interventionsChecksum,
    routability: s.manifest.routability,
    metrics: {
      meanTravelTimeSeconds: s.metrics.meanTravelTimeSeconds,
      meanWaitingTimeSeconds: s.metrics.meanWaitingTimeSeconds,
      totalDelaySeconds: s.metrics.totalDelaySeconds,
      throughputVehicles: s.metrics.throughputVehicles,
      meanStopCount: s.metrics.meanStopCount,
    },
    runFingerprint: s.manifest.runFingerprint,
    metricsChecksum: s.metricsChecksum,
  };
}

/** A seed in [0, MAX_SEED] that differs from `base`; `drawn` is used when it already differs. */
export const differentSeed = (base: number, drawn: number): number =>
  drawn !== base ? drawn : base === MAX_SEED ? base - 1 : base + 1;
/** A duration in [MIN, MAX] that differs from `base`; `drawn` is used when it already differs. */
export const differentDuration = (base: number, drawn: number): number =>
  drawn !== base ? drawn : base === MIN_RUN_DURATION_SECONDS ? base + 1 : base - 1;
/** A string guaranteed to differ from `base`, still matching ID and version patterns. */
const bump = (base: string, fresh: string, alt: string): string => (fresh !== base ? fresh : alt);

/**
 * A baseline plus 1..`maxCandidates` candidates of the same project. Each candidate field
 * is independently equal to the baseline or different, as chosen by `flags`.
 */
export function comparisonInputArbitrary(
  opts: { maxCandidates?: number; flags?: fc.Arbitrary<DiffFlags>; smallMetrics?: boolean } = {},
): fc.Arbitrary<ComparisonInput> {
  const max = opts.maxCandidates ?? MAX_COMPARISON_RUNS;
  const flagArb = opts.flags ?? diffFlagsArbitrary;
  const metricArb =
    opts.smallMetrics === true
      ? fc
          .array(smallMetricValueArbitrary, {
            minLength: D02_METRICS.length,
            maxLength: D02_METRICS.length,
          })
          .map(
            (v) =>
              Object.fromEntries(D02_METRICS.map((m, i) => [m, v[i] ?? 0])) as Record<
                D02Metric,
                number
              >,
          )
      : metricsArbitrary;
  return fc
    .integer({ min: 1, max })
    .chain((n) =>
      fc.tuple(
        fc.uniqueArray(runIdArbitrary, { minLength: n + 1, maxLength: n + 1 }),
        fc.array(rawRunArbitrary, { minLength: n + 1, maxLength: n + 1 }),
        fc.array(metricArb, { minLength: n + 1, maxLength: n + 1 }),
        fc.array(flagArb, { minLength: n, maxLength: n }),
        fc.array(fc.tuple(demandRevisionManifestArbitrary, sha256ChecksumArbitrary), {
          minLength: n + 1,
          maxLength: n + 1,
        }),
      ),
    )
    .map(([runIds, raws, metrics, flags, demandRaws]) => {
      const first = raws[0];
      const baseRaw = first as unknown as readonly [
        unknown,
        unknown,
        unknown,
        unknown,
        string,
        string,
        unknown,
      ];
      const baseRun = asRaw(baseRaw[0]);
      const baseMan = asRaw(baseRaw[1]);
      const baseVer = asRaw(baseRaw[2]);
      const baseFields: RunFields = {
        runId: runIds[0] as string,
        projectId: baseRun['projectId'] as string,
        scenarioId: baseRun['scenarioId'] as string,
        scenarioVersionId: baseRun['scenarioVersionId'] as string,
        networkRevisionId: baseRun['networkRevisionId'] as string,
        demandRevisionId: baseRun['demandRevisionId'] as string,
        seed: baseRun['seed'] as number,
        durationSeconds: baseRun['durationSeconds'] as number,
        sumoVersion: baseMan['sumoVersion'] as string,
        interventionsChecksum: baseVer['interventionsChecksum'] as string,
        routability: baseMan['routability'],
        metrics: metrics[0] as Record<D02Metric, number>,
        runFingerprint: baseRaw[4],
        metricsChecksum: baseRaw[5],
      };
      const baseline = buildSnapshot([baseRaw[0], baseRaw[1], baseRaw[2], baseRaw[3]], baseFields);
      const candidates = flags.map((fl, k) => {
        const r = raws[k + 1] as unknown as readonly [
          unknown,
          unknown,
          unknown,
          unknown,
          string,
          string,
          unknown,
        ];
        const rRun = asRaw(r[0]);
        const rMan = asRaw(r[1]);
        const rVer = asRaw(r[2]);
        const b = baseFields;
        const f: RunFields = {
          runId: runIds[k + 1] as string,
          projectId: b.projectId,
          scenarioId: fl.scenarioId
            ? bump(b.scenarioId, rRun['scenarioId'] as string, 'scn-00000000000000000000000000')
            : b.scenarioId,
          scenarioVersionId: fl.scenarioVersionId
            ? bump(
                b.scenarioVersionId,
                rRun['scenarioVersionId'] as string,
                b.scenarioVersionId === 'v000002' ? 'v000003' : 'v000002',
              )
            : b.scenarioVersionId,
          networkRevisionId: fl.networkRevisionId
            ? bump(
                b.networkRevisionId,
                rRun['networkRevisionId'] as string,
                'net-00000000000000000000000000',
              )
            : b.networkRevisionId,
          demandRevisionId: fl.demandRevisionId
            ? bump(
                b.demandRevisionId,
                rRun['demandRevisionId'] as string,
                'demand-00000000000000000000000000',
              )
            : b.demandRevisionId,
          seed: fl.seed ? differentSeed(b.seed, rRun['seed'] as number) : b.seed,
          durationSeconds: fl.durationSeconds
            ? differentDuration(b.durationSeconds, rRun['durationSeconds'] as number)
            : b.durationSeconds,
          sumoVersion: fl.sumoVersion
            ? bump(b.sumoVersion, rMan['sumoVersion'] as string, '0.0.1')
            : b.sumoVersion,
          interventionsChecksum: fl.interventionsChecksum
            ? bump(
                b.interventionsChecksum,
                rVer['interventionsChecksum'] as string,
                `sha256:${'f'.repeat(64)}`,
              )
            : b.interventionsChecksum,
          routability: fl.routability ? rMan['routability'] : b.routability,
          metrics: metrics[k + 1] as Record<D02Metric, number>,
          runFingerprint: r[4],
          metricsChecksum: r[5],
        };
        return buildSnapshot([r[0], r[1], r[2], r[3]], f);
      });
      const demand = new Map<string, DemandSnapshot>();
      [baseline, ...candidates].forEach((s, k) => {
        const id = s.run.demandRevisionId;
        const d = demandRaws[k];
        if (demand.has(id) || d === undefined) return;
        demand.set(
          id,
          buildDemandSnapshot(d[0], d[1], s.run.projectId, id, s.run.networkRevisionId),
        );
      });
      return { baseline, candidates, flags, demand };
    });
}

/** Reads the identity fields of a snapshot (used by tests that rebuild snapshots). */
export const snapshotFields = fieldsOf;

/** Builds a contract-valid Demand_Snapshot for one demand revision from drawn documents. */
export function buildDemandSnapshot(
  rawManifest: unknown,
  checksum: string,
  projectId: string,
  demandRevisionId: string,
  networkRevisionId: string,
): DemandSnapshot {
  const manifest = parseContract('DemandRevisionManifest', {
    ...asRaw(rawManifest),
    demandRevisionId,
    networkRevisionId,
  });
  if (!manifest.ok) throw new Error(`demand arbitrary invalid: ${JSON.stringify(manifest.issues)}`);
  return {
    manifest: manifest.value,
    manifestS3Key: demandManifestKey({ projectId, demandRevisionId }),
    manifestChecksum: checksum,
  };
}
