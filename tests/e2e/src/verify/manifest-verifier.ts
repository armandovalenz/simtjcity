import { createHash } from 'node:crypto';
import { parseContract } from '@simtj/contracts';

export type ManifestProblemKind = 'CONTRACT' | 'CHECKSUM' | 'MISSING' | 'NOT_LISTED';
export interface ManifestProblem {
  readonly kind: ManifestProblemKind;
  readonly key: string;
}
export interface ManifestVerdict {
  readonly ok: boolean;
  readonly code: 'E2E_MANIFEST_UNVERIFIED' | null;
  readonly runId: string | null;
  readonly problems: readonly ManifestProblem[];
}

const sha = (b: Uint8Array | string): string => `sha256:${createHash('sha256').update(b).digest('hex')}`;

/** Exit code 0 is not success: the manifest, checksums and required files decide. */
export function verifyManifest(
  manifestJson: unknown,
  artifacts: ReadonlyMap<string, Uint8Array | string>,
): ManifestVerdict {
  const parsed = parseContract('ResultManifest', manifestJson);
  if (!parsed.ok) {
    return { ok: false, code: 'E2E_MANIFEST_UNVERIFIED', runId: null, problems: [{ kind: 'CONTRACT', key: '$' }] };
  }
  const m = parsed.value;
  const problems: ManifestProblem[] = [];
  const listed = new Set(m.artifactChecksums.map((a) => a.s3Key));
  for (const a of m.artifactChecksums) {
    const body = artifacts.get(a.s3Key);
    if (body === undefined) problems.push({ kind: 'MISSING', key: a.s3Key });
    else if (sha(body) !== a.checksum) problems.push({ kind: 'CHECKSUM', key: a.s3Key });
  }
  const trajectories = m.trajectoryKeys;
  const required: string[] = [];
  if (m.metricsKey === undefined) problems.push({ kind: 'MISSING', key: 'metrics.json' });
  else required.push(m.metricsKey);
  if (trajectories.length === 0) problems.push({ kind: 'MISSING', key: 'trajectories/' });
  else required.push(...trajectories);
  for (const k of required) {
    if (!listed.has(k)) problems.push({ kind: 'NOT_LISTED', key: k });
  }
  return {
    ok: problems.length === 0,
    code: problems.length === 0 ? null : 'E2E_MANIFEST_UNVERIFIED',
    runId: m.runId,
    problems,
  };
}
