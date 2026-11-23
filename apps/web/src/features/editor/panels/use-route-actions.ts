// Route editing shared by the side panel and the map clicks of the Routes and Stops tools. A new
// route stays a local draft until it has 2 stops, then it becomes an UPSERT_TRANSIT_ROUTE
// operation (4.1). Stops are only ever picked from the network's existing stops (4.10).
import { newRouteId, type NetworkContext, type TransitRouteDef } from '@simtj/scenario-engine';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { useTool } from './tool-context';
import { useEffectiveNetwork } from './use-effective';
export const DEFAULT_HEADWAY_MINUTES = 10;
/** Pure: the stops on a road segment or its twin, by ID. */
export function stopsOnEdge(ctx: NetworkContext, edgeId: string): string[] {
  const twin = ctx.edges.get(edgeId)?.twinEdgeId ?? null;
  return [...ctx.stops.values()]
    .filter((s) => s.edgeId === edgeId || (twin !== null && s.edgeId === twin))
    .map((s) => s.stopId)
    .sort();
}
/**
 * Pure: the stops a click on `edgeId` adds to `route`. The Routes tool adds every stop of the road
 * segment not yet on the route, the Stops tool adds one.
 */
export function stopsToAdd(
  ctx: NetworkContext,
  route: readonly string[],
  edgeId: string,
  tool: 'routes' | 'stops',
): string[] {
  const fresh = stopsOnEdge(ctx, edgeId).filter((id) => !route.includes(id));
  return tool === 'routes' ? fresh : fresh.slice(0, 1);
}
export type EdgeClickResult = 'added' | 'noStop' | 'unavailable';
export interface RouteActions {
  readonly active: TransitRouteDef | null;
  readonly isDraft: boolean;
  readonly save: (next: TransitRouteDef) => void;
  readonly start: () => TransitRouteDef | null;
  readonly addFromEdge: (edgeId: string, tool: 'routes' | 'stops') => EdgeClickResult;
}
export function useRouteActions(): RouteActions {
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const eff = useEffectiveNetwork();
  const { activeRouteId, setActiveRouteId } = useTool();
  const ctx = state.area?.context;
  const draft = state.routeDraft;
  const active: TransitRouteDef | null =
    draft !== null && activeRouteId === draft.routeId
      ? {
          routeId: draft.routeId,
          stopIds: [...draft.stopIds],
          headwayMinutes: draft.headwayMinutes,
        }
      : (eff?.transitRoutes.get(activeRouteId ?? '') ?? null);
  const isDraft = draft !== null && active?.routeId === draft.routeId;
  const editable =
    ctx !== undefined &&
    eff !== null &&
    state.working !== null &&
    state.preview === null &&
    state.save.kind !== 'inFlight';
  const save = (next: TransitRouteDef): void => {
    if (isDraft && next.stopIds.length < 2) {
      dispatch({
        type: 'routeDraftChanged',
        draft: {
          routeId: next.routeId,
          stopIds: next.stopIds,
          headwayMinutes: next.headwayMinutes,
        },
      });
      return;
    }
    dispatch({ type: 'edit', action: { kind: 'upsertRoute', route: next } });
  };
  const start = (): TransitRouteDef | null => {
    if (!editable || !availability['transit.new'] || draft !== null) return null;
    const taken = new Set<string>([...ctx.baseTransitRoutes.keys(), ...eff.transitRoutes.keys()]);
    const routeId = newRouteId(taken, Math.random);
    dispatch({
      type: 'routeDraftChanged',
      draft: { routeId, stopIds: [], headwayMinutes: DEFAULT_HEADWAY_MINUTES },
    });
    setActiveRouteId(routeId);
    return { routeId, stopIds: [], headwayMinutes: DEFAULT_HEADWAY_MINUTES };
  };
  const addFromEdge = (edgeId: string, tool: 'routes' | 'stops'): EdgeClickResult => {
    if (!editable || !(availability['transit.edit'] || availability['transit.new'])) {
      return 'unavailable';
    }
    // With no active route, a click starts the draft route (or continues the open draft).
    let route = active;
    let asDraft = isDraft;
    if (route === null && draft !== null) {
      route = {
        routeId: draft.routeId,
        stopIds: [...draft.stopIds],
        headwayMinutes: draft.headwayMinutes,
      };
      setActiveRouteId(draft.routeId);
      asDraft = true;
    }
    if (route === null) {
      route = start();
      asDraft = true;
    }
    if (route === null) return 'unavailable';
    const add = stopsToAdd(ctx, route.stopIds, edgeId, tool);
    if (add.length === 0) return 'noStop';
    const next = { ...route, stopIds: [...route.stopIds, ...add] };
    if (asDraft && next.stopIds.length < 2) {
      dispatch({
        type: 'routeDraftChanged',
        draft: {
          routeId: next.routeId,
          stopIds: next.stopIds,
          headwayMinutes: next.headwayMinutes,
        },
      });
    } else {
      dispatch({ type: 'edit', action: { kind: 'upsertRoute', route: next } });
    }
    return 'added';
  };
  return { active, isDraft, save, start, addFromEdge };
}
