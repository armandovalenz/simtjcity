// The reads behind the run labels (Requirement 18): a scenario's `name` and a listed run's scenario
// and version. Each ID is read once per source (one source per displayed view), and every failure
// resolves to `null`, so a label lookup never fails the view that asked for it.
import type { ApiClient } from '../../../shared';
import type { RunRef } from '../model/run-labels';
import { runsGet, scenariosGet } from './endpoints';

export interface RunNameSource {
  /** The scenario `name`, or `null` when the read failed. */
  readonly scenarioName: (scenarioId: string) => Promise<string | null>;
  /** The run's scenario and version, or `null` when the read failed. */
  readonly runRef: (runId: string) => Promise<RunRef | null>;
}

function cached<T>(read: (id: string) => Promise<T | null>): (id: string) => Promise<T | null> {
  const cache = new Map<string, Promise<T | null>>();
  return (id) => {
    const hit = cache.get(id);
    if (hit !== undefined) return hit;
    const pending = Promise.resolve()
      .then(() => read(id))
      .catch(() => null);
    cache.set(id, pending);
    return pending;
  };
}

export function createRunNameSource(api: ApiClient, projectId: string): RunNameSource {
  return {
    scenarioName: cached((scenarioId) =>
      api
        .send(scenariosGet, { params: { projectId, scenarioId } })
        .then((r) => (r.ok ? r.data.name : null)),
    ),
    runRef: cached((runId) =>
      api.send(runsGet, { params: { runId } }).then((r) =>
        r.ok
          ? {
              runId: r.data.runId,
              scenarioId: r.data.scenarioId,
              scenarioVersionId: r.data.scenarioVersionId,
            }
          : null,
      ),
    ),
  };
}
