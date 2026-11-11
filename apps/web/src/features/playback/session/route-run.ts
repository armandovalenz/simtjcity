// Run selection (Requirements 15.1, 15.2; PB-1, PB-14). The `runId` search parameter wins, then
// `map.view.runId`, then none. An invalid string counts as none.
import { ID_PATTERNS } from '@simtj/contracts';
import type { SharedViewState } from '../../../shared';

export interface ResolvedRun {
  runId: string | null;
  source: 'search' | 'view' | null;
}

export function resolveRunId(
  search: URLSearchParams | string,
  mapView: Pick<SharedViewState, 'runId'> | null,
): ResolvedRun {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const fromSearch = params.get('runId');
  if (fromSearch !== null && ID_PATTERNS.run.test(fromSearch)) {
    return { runId: fromSearch, source: 'search' };
  }
  const fromView = mapView?.runId;
  if (fromView !== undefined && ID_PATTERNS.run.test(fromView)) {
    return { runId: fromView, source: 'view' };
  }
  return { runId: null, source: null };
}

/** Centre of the Zona Río study area (`fixtures/zona-rio/boundary.geojson`), inside the service region. */
const ZONA_RIO_CENTER: readonly [number, number] = [-117.0175, 32.525];

/** The camera used when `map.view` is still empty. */
export function defaultView(): SharedViewState {
  return { center: [ZONA_RIO_CENTER[0], ZONA_RIO_CENTER[1]], zoom: 14, bearing: 0, pitch: 60 };
}

/** The view to write so `map.view.runId` equals `runId` (15.1); other fields are kept. */
export function withRunId(view: SharedViewState | null, runId: string): SharedViewState {
  return { ...(view ?? defaultView()), runId };
}

export interface RouteBus {
  get(name: 'map.view'): SharedViewState | null;
  set(name: 'map.view', value: SharedViewState | null): boolean;
}

export interface RouteNavigation {
  /** Writes `?runId=` with a `replace` navigation (PB-14). */
  replaceSearchRunId(runId: string): void;
}

/**
 * Applies the 15.1 and PB-14 write rules once per resolution and returns the run to load.
 * The `map.view.runId` write happens before the caller issues any request.
 */
export function applyRouteRun(
  resolved: ResolvedRun,
  bus: RouteBus,
  nav: RouteNavigation,
): string | null {
  if (resolved.runId === null) return null;
  if (resolved.source === 'search') {
    const view = bus.get('map.view');
    if (view?.runId !== resolved.runId) bus.set('map.view', withRunId(view, resolved.runId));
  } else {
    nav.replaceSearchRunId(resolved.runId);
  }
  return resolved.runId;
}
