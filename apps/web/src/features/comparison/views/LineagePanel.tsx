// Lineage_Panel (Requirements 10.1 to 10.4, 11.4, P1). One ordered list per provenance entry,
// following `parentVersionId` to `v000001` through `versions.get` with a per-view cache. It renders
// independently of the table, so a failed read leaves the table in place (10.4).
import { MAX_LINEAGE_DEPTH, type ComparisonResult, type ScenarioVersion } from '@simtj/contracts';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { Panel, useApiClient, useT } from '../../../shared';
import { versionsGet } from '../api/endpoints';
import { useRunLabel } from './run-labels';
import { H3_CLASS, LIST_CLASS } from './styles';
import { SourceDisclosure, type SourceDetail } from './SourceDisclosure';
import {
  nearestSharedAncestor,
  walkLineage,
  type LineageChain,
  type VersionReader,
} from '../model/lineage';

export interface LineagePanelProps {
  readonly result: ComparisonResult;
  /** Test seam; production reads through the Api_Client. */
  readonly reader?: VersionReader;
}

type Loaded = { readonly runId: string; readonly scenarioId: string; readonly chain: LineageChain };

function versionDetails(v: ScenarioVersion, t: ReturnType<typeof useT>): SourceDetail[] {
  return [
    { labelKey: 'comparison.lineage.versionId', value: v.versionId },
    {
      labelKey: 'comparison.lineage.parentVersion',
      value: v.parentVersionId ?? t('comparison.lineage.noParent'),
    },
    { labelKey: 'comparison.lineage.createdAt', value: v.createdAt },
    { labelKey: 'comparison.lineage.operationCount', value: String(v.operationCount) },
    { labelKey: 'comparison.lineage.networkRevisionId', value: v.networkRevisionId },
    { labelKey: 'comparison.lineage.demandRevisionId', value: v.demandRevisionId },
  ];
}

export function LineagePanel({ result, reader }: LineagePanelProps): ReactElement {
  const t = useT();
  const api = useApiClient();
  const labelOf = useRunLabel();
  const [chains, setChains] = useState<readonly Loaded[] | null>(null);
  const cacheKey = result.comparisonId;
  const read = useMemo<VersionReader>(() => {
    if (reader !== undefined) return reader;
    const cache = new Map<string, Promise<ScenarioVersion | null>>();
    return (scenarioId, versionId) => {
      const key = `${scenarioId}/${versionId}`;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const pending = api
        .send(versionsGet, { params: { projectId: result.projectId, scenarioId, versionId } })
        .then((r) => (r.ok ? r.data : null));
      cache.set(key, pending);
      return pending;
    };
    // The cache lives for one displayed comparison.
  }, [api, reader, cacheKey, result.projectId]);

  useEffect(() => {
    let live = true;
    void Promise.all(
      result.provenance.map(async (p) => ({
        runId: p.runId,
        scenarioId: p.scenarioId,
        chain: await walkLineage(read, p.scenarioId, p.scenarioVersionId, MAX_LINEAGE_DEPTH),
      })),
    ).then((loaded) => {
      if (live) setChains(loaded);
    });
    return () => {
      live = false;
    };
  }, [read, result.provenance]);

  if (chains === null) return <p role="status">{t('comparison.lineage.loading')}</p>;
  const baseline = chains.find((c) => c.runId === result.baselineRunId);
  return (
    <Panel aria-labelledby="lineage-heading">
      <h3 id="lineage-heading" className={`${H3_CLASS} mt-0`}>
        {t('comparison.lineage.heading')}
      </h3>
      {chains.map((entry) => {
        const isCandidate = entry.runId !== result.baselineRunId;
        const sameScenario = baseline !== undefined && baseline.scenarioId === entry.scenarioId;
        const shared =
          isCandidate && sameScenario ? nearestSharedAncestor(baseline.chain, entry.chain) : null;
        return (
          <div key={entry.runId} className="mb-4 last:mb-0">
            {labelOf(entry.runId).named ? (
              <>
                <h4 className="m-0 text-sm">{labelOf(entry.runId).label}</h4>
                <p className="mb-2 mt-0 font-mono text-xs text-muted">
                  {t('comparison.lineage.chain', { runId: entry.runId })}
                </p>
              </>
            ) : (
              <h4 className="mb-2 font-mono text-sm">
                {t('comparison.lineage.chain', { runId: entry.runId })}
              </h4>
            )}
            <ol className={`${LIST_CLASS} border-l-2 border-line-strong pl-4`}>
              {entry.chain.versions.map((v) => (
                <li key={v.versionId} className="font-mono text-sm">
                  {v.versionId}
                  {v.createdBy.kind === 'AI_APPROVED' ? (
                    <strong className="ml-2 rounded-sm border border-line-strong px-1.5 text-xs uppercase">
                      {t('comparison.lineage.aiApproved')}
                    </strong>
                  ) : null}
                  <SourceDisclosure groups={[versionDetails(v, t)]} />
                </li>
              ))}
            </ol>
            {entry.chain.complete ? null : (
              <p className="mb-0 mt-2 text-muted">{t('comparison.lineage.incomplete')}</p>
            )}
            {isCandidate && sameScenario ? (
              <p className="mb-0 mt-2 text-muted">
                {shared === null
                  ? t('comparison.lineage.noSharedAncestor')
                  : t('comparison.lineage.sharedAncestor', { versionId: shared })}
              </p>
            ) : null}
          </div>
        );
      })}
    </Panel>
  );
}
