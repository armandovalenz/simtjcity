// Lineage (Requirements 10.1, 10.3, 10.4). Follows `parentVersionId` from a version to `v000001`
// through an injected reader, so the cache and the endpoint stay outside the pure logic.
import type { ScenarioVersion } from '@simtj/contracts';

type ScenarioId = ScenarioVersion['scenarioId'];
type VersionId = ScenarioVersion['versionId'];

export type VersionReader = (
  scenarioId: ScenarioId,
  versionId: VersionId,
) => Promise<ScenarioVersion | null>;

export interface LineageChain {
  readonly start: VersionId;
  readonly versions: readonly ScenarioVersion[];
  readonly complete: boolean;
}

/** Complete only when `v000001` was reached without a failed read inside `maxDepth` versions. */
export async function walkLineage(
  read: VersionReader,
  scenarioId: ScenarioId,
  start: VersionId,
  maxDepth: number,
): Promise<LineageChain> {
  const versions: ScenarioVersion[] = [];
  let next: VersionId | null = start;
  while (next !== null) {
    if (versions.length >= maxDepth) return { start, versions, complete: false };
    let version: ScenarioVersion | null;
    try {
      version = await read(scenarioId, next);
    } catch {
      version = null;
    }
    if (version === null) return { start, versions, complete: false };
    versions.push(version);
    next = version.parentVersionId;
  }
  return { start, versions, complete: true };
}

/** First version of `candidate` (itself included) that is also in `baseline`, else `null`. */
export function nearestSharedAncestor(
  baseline: LineageChain,
  candidate: LineageChain,
): VersionId | null {
  const inBaseline = new Set(baseline.versions.map((v) => v.versionId));
  for (const v of candidate.versions) {
    if (inBaseline.has(v.versionId)) return v.versionId;
  }
  return null;
}
