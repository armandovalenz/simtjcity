// Run artifact verification over bytes (Requirements 2.2–2.7). Checks run in the order
// of `RunArtifactCheckName` and stop at the first failure. Metric values leave only
// through `VerifiedRun.metrics`.
import {
  parseContract,
  sha256Hex,
  type ResultManifest,
  type Run,
  type RunMetrics,
} from '@simtj/contracts';

export type RunArtifactCheckName =
  | 'MANIFEST_MISSING'
  | 'MANIFEST_CHECKSUM'
  | 'MANIFEST_CONTRACT'
  | 'MANIFEST_RUN_FIELDS'
  | 'METRICS_KEY'
  | 'METRICS_MISSING'
  | 'METRICS_CHECKSUM'
  | 'METRICS_CONTRACT'
  | 'METRICS_RUN_ID';

export const RUN_ARTIFACT_CHECK_ORDER: readonly RunArtifactCheckName[] = Object.freeze([
  'MANIFEST_MISSING',
  'MANIFEST_CHECKSUM',
  'MANIFEST_CONTRACT',
  'MANIFEST_RUN_FIELDS',
  'METRICS_KEY',
  'METRICS_MISSING',
  'METRICS_CHECKSUM',
  'METRICS_CONTRACT',
  'METRICS_RUN_ID',
] as const);

export interface VerifiedRun {
  run: Run;
  manifest: ResultManifest;
  metrics: RunMetrics;
  metricsChecksum: string;
}

export function checksumOf(bytes: Uint8Array): string {
  return `sha256:${sha256Hex(bytes)}`;
}

/** Strict UTF-8 then JSON; any failure is `undefined` so the caller reports its contract check. */
export function parseJsonBytes(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return undefined;
  }
}

export function verifyRunArtifacts(i: {
  run: Run;
  manifestBytes: Uint8Array | null;
  metricsBytes: Uint8Array | null;
}): { ok: true; verified: VerifiedRun } | { ok: false; failedCheck: RunArtifactCheckName } {
  const fail = (
    failedCheck: RunArtifactCheckName,
  ): { ok: false; failedCheck: RunArtifactCheckName } => ({
    ok: false,
    failedCheck,
  });
  const { run } = i;
  if (i.manifestBytes === null) return fail('MANIFEST_MISSING');
  if (
    run.resultManifestChecksum !== undefined &&
    checksumOf(i.manifestBytes) !== run.resultManifestChecksum
  ) {
    return fail('MANIFEST_CHECKSUM');
  }
  const manifestParsed = parseContract('ResultManifest', parseJsonBytes(i.manifestBytes));
  if (!manifestParsed.ok) return fail('MANIFEST_CONTRACT');
  const manifest = manifestParsed.value;
  // `status` joins the equal-fields rule: a SUCCEEDED run whose manifest says otherwise
  // is not a success (exit code zero is not success).
  if (
    manifest.runId !== run.runId ||
    manifest.status !== 'SUCCEEDED' ||
    manifest.scenarioVersionId !== run.scenarioVersionId ||
    manifest.networkRevisionId !== run.networkRevisionId ||
    manifest.demandRevisionId !== run.demandRevisionId ||
    manifest.seed !== run.seed ||
    manifest.durationSeconds !== run.durationSeconds
  ) {
    return fail('MANIFEST_RUN_FIELDS');
  }
  const metricsKey = manifest.metricsKey;
  const entries =
    metricsKey === undefined
      ? []
      : manifest.artifactChecksums.filter((e) => e.s3Key === metricsKey);
  if (metricsKey === undefined || entries.length !== 1) return fail('METRICS_KEY');
  const entry = entries[0];
  if (entry === undefined) return fail('METRICS_KEY');
  if (i.metricsBytes === null) return fail('METRICS_MISSING');
  const metricsChecksum = checksumOf(i.metricsBytes);
  if (metricsChecksum !== entry.checksum) return fail('METRICS_CHECKSUM');
  const metricsParsed = parseContract('RunMetrics', parseJsonBytes(i.metricsBytes));
  if (!metricsParsed.ok) return fail('METRICS_CONTRACT');
  if (metricsParsed.value.runId !== run.runId) return fail('METRICS_RUN_ID');
  return { ok: true, verified: { run, manifest, metrics: metricsParsed.value, metricsChecksum } };
}
