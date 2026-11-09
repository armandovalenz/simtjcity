// buildRunInputManifest (Requirements 1.12, 2.6, 3.15, 3.21). Pure: it copies every artifact
// checksum from the producer's own record (network manifest, scenario version, demand
// manifest) and lists the two manifests with the SHA-256 of the bytes `run-create` read. The
// runner recomputes each checksum before it uses an artifact.
import {
  RunInputManifestSchema,
  RUN_INPUT_ARTIFACT_ROLES,
  runResultManifestKey,
  type DemandRevisionManifest,
  type NetworkRevisionManifest,
  type Run,
  type RunInputArtifact,
  type RunInputManifest,
  type ScenarioVersion,
} from '@simtj/contracts';
import { StoredContractError } from './admission.js';

/** Seconds kept between the runner's own deadline and the Fargate task timeout (2.6). */
export const RUNTIME_MARGIN_SECONDS = 120;

export interface ManifestRef<M> {
  readonly manifest: M;
  readonly s3Key: string;
  /** `sha256:<hex>` of the bytes that were read. */
  readonly checksum: string;
}

export interface RunInputSources {
  readonly run: Run;
  readonly version: ScenarioVersion;
  readonly network: ManifestRef<NetworkRevisionManifest>;
  readonly demand: ManifestRef<DemandRevisionManifest>;
  readonly runTaskTimeoutSeconds: number;
  readonly maxUnroutableFraction: string;
  readonly telemetry: boolean;
}

/** `projects/{projectId}/runs/{runId}/outputs/`, derived from the Key_Builder. */
export function outputPrefixOf(args: { projectId: string; runId: string }): string {
  const manifestKey = runResultManifestKey(args);
  return manifestKey.slice(0, manifestKey.length - 'manifest.json'.length);
}

function artifactOf<R extends string>(
  entries: readonly { role: R; s3Key: string; checksum: string }[],
  role: R,
  contract: string,
): { s3Key: string; checksum: string } {
  const found = entries.find((e) => e.role === role);
  if (found === undefined) throw new StoredContractError(contract);
  return { s3Key: found.s3Key, checksum: found.checksum };
}

export function buildRunInputManifest(src: RunInputSources): RunInputManifest {
  const { run, version, network, demand } = src;
  const nets = network.manifest.artifacts;
  const dems = demand.manifest.artifacts;
  const artifacts: RunInputArtifact[] = [
    { role: 'network', ...artifactOf(nets, 'network', 'NetworkRevisionManifest') },
    { role: 'networkManifest', s3Key: network.s3Key, checksum: network.checksum },
    { role: 'roads', ...artifactOf(nets, 'roads', 'NetworkRevisionManifest') },
    {
      role: 'patchSet',
      s3Key: version.interventionsS3Key,
      checksum: version.interventionsChecksum,
    },
    { role: 'demandManifest', s3Key: demand.s3Key, checksum: demand.checksum },
    { role: 'vtypes', ...artifactOf(dems, 'vtypes', 'DemandRevisionManifest') },
    { role: 'routes', ...artifactOf(dems, 'routes', 'DemandRevisionManifest') },
  ];
  // Keep the contract's role order, whatever the order above.
  artifacts.sort(
    (a, b) => RUN_INPUT_ARTIFACT_ROLES.indexOf(a.role) - RUN_INPUT_ARTIFACT_ROLES.indexOf(b.role),
  );
  const manifest = {
    schemaVersion: '1.0.0',
    runId: run.runId,
    projectId: run.projectId,
    scenarioId: run.scenarioId,
    scenarioVersionId: run.scenarioVersionId,
    networkRevisionId: run.networkRevisionId,
    demandRevisionId: run.demandRevisionId,
    interventionsChecksum: version.interventionsChecksum,
    seed: run.seed,
    durationSeconds: run.durationSeconds,
    maxRuntimeSeconds: src.runTaskTimeoutSeconds - RUNTIME_MARGIN_SECONDS,
    maxUnroutableFraction: src.maxUnroutableFraction,
    telemetry: src.telemetry,
    outputPrefix: outputPrefixOf(run),
    correlationId: run.correlationId,
    createdAt: run.createdAt,
    artifacts,
  };
  const parsed = RunInputManifestSchema.safeParse(manifest);
  if (!parsed.success) throw new StoredContractError('RunInputManifest');
  return parsed.data;
}
