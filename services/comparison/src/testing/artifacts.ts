// Test helper: serialises a RunSnapshot into the exact bytes `verifyRunArtifacts` reads,
// with optional, independent defects. Each defect breaks exactly one named check.
import { canonicalJson } from '@simtj/contracts';
import { checksumOf } from '../eligibility/run-artifacts.js';
import type { RunSnapshot } from '../engine/snapshots.js';

export interface Defects {
  manifestMissing?: boolean;
  manifestChecksumBad?: boolean;
  manifestGarbage?: boolean;
  manifestSeedMismatch?: boolean;
  metricsKeyDuplicated?: boolean;
  metricsMissing?: boolean;
  metricsChecksumBad?: boolean;
  metricsExtraKey?: boolean;
  metricsRunIdOther?: string;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

export function artifactsFor(
  s: RunSnapshot,
  d: Defects = {},
): { run: RunSnapshot['run']; manifestBytes: Uint8Array | null; metricsBytes: Uint8Array | null } {
  const metricsDoc: Record<string, unknown> = {
    ...s.metrics,
    ...(d.metricsExtraKey === true ? { extra: 1 } : {}),
    ...(d.metricsRunIdOther !== undefined ? { runId: d.metricsRunIdOther } : {}),
  };
  const goodMetricsBytes = enc(canonicalJson(metricsDoc));
  const metricsChecksum =
    d.metricsChecksumBad === true ? `sha256:${'e'.repeat(64)}` : checksumOf(goodMetricsBytes);
  const metricsKey = s.manifest.metricsKey ?? '';
  const entries = s.manifest.artifactChecksums.map((e) =>
    e.s3Key === metricsKey ? { ...e, checksum: metricsChecksum } : e,
  );
  const withDup =
    d.metricsKeyDuplicated === true
      ? [...entries, { s3Key: metricsKey, checksum: metricsChecksum }]
      : entries;
  const manifestDoc = {
    ...s.manifest,
    seed:
      d.manifestSeedMismatch === true
        ? s.manifest.seed === 0
          ? 1
          : s.manifest.seed - 1
        : s.manifest.seed,
    artifactChecksums: withDup,
  };
  const manifestBytes =
    d.manifestMissing === true
      ? null
      : enc(d.manifestGarbage === true ? '{not json' : canonicalJson(manifestDoc));
  const base = { ...s.run };
  delete base.resultManifestChecksum;
  const run =
    d.manifestChecksumBad === true
      ? { ...base, resultManifestChecksum: `sha256:${'d'.repeat(64)}` }
      : manifestBytes !== null
        ? { ...base, resultManifestChecksum: checksumOf(manifestBytes) }
        : base;
  return { run, manifestBytes, metricsBytes: d.metricsMissing === true ? null : goodMetricsBytes };
}
