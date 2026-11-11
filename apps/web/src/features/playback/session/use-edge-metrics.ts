// Loads the edge metrics once per results view (Requirement 5). `null` means "not available" for
// every reason (no key, still loading, failed): the toggle stays disabled with the existing copy.
import { useEffect, useState } from 'react';
import type { ClientLogger } from '../../../shared/logging/types';
import type { Run, RunResultsView } from '../chunks/types';
import { loadEdgeMetrics, type EdgeMetrics } from './edge-metrics';

export function useEdgeMetrics(
  view: RunResultsView | null,
  run: Run | null,
  fetchFn: typeof fetch,
  logger: ClientLogger,
  correlationId: string,
): EdgeMetrics | null {
  const [metrics, setMetrics] = useState<EdgeMetrics | null>(null);
  const runId = run?.runId;
  useEffect(() => {
    setMetrics(null);
    if (view === null || run === null || view.manifest.edgeMetricsKey === undefined) {
      return undefined;
    }
    const controller = new AbortController();
    void loadEdgeMetrics(view, run, {
      fetchFn,
      logger,
      correlationId,
      signal: controller.signal,
    }).then((outcome) => {
      if (!controller.signal.aborted && outcome.status === 'ready') setMetrics(outcome.metrics);
    });
    return () => {
      controller.abort();
    };
    // One load per results view of one run; the logger and fetch are stable dependencies.
  }, [view, runId, fetchFn, logger, correlationId]);
  return metrics;
}
