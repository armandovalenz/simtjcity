// From the editor session to the context menu: which item is selected, what the user calls it, and
// the plain snapshot `deriveMenuItems` reads. Pure: the caller passes what hooks supplied.
import {
  applyPatchSet,
  groupPhaseEditJunctionIds,
  resetSignalJunctionIds,
  type EffectiveNetwork,
} from '@simtj/scenario-engine';
import type { EditorState } from '../session/editor-state';
import { studyAreaJunctions } from '../session/editor-state';
import { zoneCentroid } from '../demand/logic/desire-lines';
import { removalCheck } from '../map/signal-sharing';
import type { EditorMessageKey, MessageParams } from '../i18n/editor-messages';
import type { MenuInput, MenuTarget } from './menu-model';
type Translate = (key: EditorMessageKey, params?: MessageParams) => string;
/**
 * The item the menu acts on: the selected road segment, intersection, bus stop or trip line, else
 * the bus route chosen on the map or in the route editor (`activeRouteId`, UI state of the tool
 * context), else the highlighted zone. A selection of any other kind is not a menu item.
 */
export function targetOfState(
  state: EditorState,
  activeRouteId: string | null = null,
): MenuTarget | null {
  const selection = state.selection;
  if (
    selection !== null &&
    (selection.kind === 'edge' ||
      selection.kind === 'junction' ||
      selection.kind === 'stop' ||
      selection.kind === 'desireLine')
  ) {
    return { kind: selection.kind, id: selection.id };
  }
  if (activeRouteId !== null && routeOf(state, activeRouteId) !== null) {
    return { kind: 'route', id: activeRouteId };
  }
  const zoneId = state.zones.selectedZoneId;
  return zoneId === null ? null : { kind: 'zone', id: zoneId };
}
/** Changes whenever the selection does, so an open menu can tell its item was replaced. */
export function selectionKey(state: EditorState): string {
  return `${state.selection?.kind ?? ''}:${state.selection?.id ?? ''}|${state.zones.selectedZoneId ?? ''}`;
}
/** The two zone IDs of a desire line ID (`desireLineId` in `demand/logic/desire-lines.ts`). */
export function zonesOfLine(lineId: string): readonly [string, string] | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(lineId);
  } catch {
    return null;
  }
  const parts = decoded.split('\u0000');
  return parts.length === 2 ? [parts[0] as string, parts[1] as string] : null;
}
/**
 * A bus route as the editor shows it: the local draft, else the route in the Working_Patch_Set's
 * effective network, else the network revision's own route. `null` when no such route exists.
 */
export function routeOf(
  state: EditorState,
  routeId: string,
): { readonly name?: string | undefined; readonly stopIds: readonly string[] } | null {
  const draft = state.routeDraft;
  if (draft !== null && draft.routeId === routeId) return draft;
  const ctx = state.area?.context;
  if (ctx === undefined) return null;
  const effective = state.working === null ? null : applyPatchSet(ctx, state.working);
  return effective?.transitRoutes.get(routeId) ?? ctx.baseTransitRoutes.get(routeId) ?? null;
}
function zoneName(state: EditorState, zoneId: string): string {
  const name = state.zones.draft.zones.find((z) => z.zoneId === zoneId)?.name;
  return name === undefined || name.trim() === '' ? zoneId : name;
}
/**
 * What the user calls the item: a street name (the ID when the road segment has none), the
 * intersection or bus stop ID, a zone name, or "{origin} to {destination}" for a trip line.
 */
export function targetLabel(state: EditorState, target: MenuTarget, t: Translate): string {
  const ctx = state.area?.context;
  switch (target.kind) {
    case 'edge': {
      const name = ctx?.edges.get(target.id)?.name;
      return name === undefined || name === null || name.trim() === '' ? target.id : name;
    }
    case 'junction':
    case 'stop':
      return target.id;
    case 'route': {
      const name = routeOf(state, target.id)?.name;
      return name === undefined || name.trim() === '' ? target.id : name;
    }
    case 'zone':
      return zoneName(state, target.id);
    case 'desireLine': {
      const ends = zonesOfLine(target.id);
      return ends === null
        ? target.id
        : t('editor.desireLines.row', {
            origin: zoneName(state, ends[0]),
            destination: zoneName(state, ends[1]),
          });
    }
  }
}
export interface MenuInputSources {
  readonly state: EditorState;
  readonly availability: Readonly<Record<string, boolean>>;
  readonly effective: EffectiveNetwork | null;
  /** `joinedSignalJunctionIds`; null without the SUMO geometry. */
  readonly joined: ReadonlySet<string> | null;
  /** The route being edited: its stops, and whether it is still the local draft. */
  readonly route: { readonly stopIds: readonly string[]; readonly isDraft: boolean } | null;
  readonly spin: boolean;
}
export function buildMenuInput(target: MenuTarget, src: MenuInputSources): MenuInput {
  const { state, effective } = src;
  const ctx = state.area?.context;
  const hasScenario = state.mode === 'version' && state.working !== null && state.version !== null;
  const zonesLoaded =
    state.zones.kind === 'ready' && state.zones.zoneSet !== null && !state.zones.networkMismatch;
  const edgeInfo = target.kind === 'edge' ? ctx?.edges.get(target.id) : undefined;
  const junctionInfo = target.kind === 'junction' ? ctx?.junctions.get(target.id) : undefined;
  return {
    target,
    availability: src.availability,
    gate: {
      scenario: !hasScenario ? 'none' : state.readOnly ? 'readOnly' : 'open',
      previewOpen: state.preview !== null,
      saveInFlight: state.save.kind === 'inFlight',
    },
    edge:
      edgeInfo === undefined
        ? null
        : {
            inStudyArea: edgeInfo.inStudyArea,
            direction: effective?.direction.get(target.id) ?? edgeInfo.baseDirection,
            baseDirection: edgeInfo.baseDirection,
          },
    junction:
      junctionInfo === undefined || ctx === undefined
        ? null
        : {
            inStudyArea: studyAreaJunctions(ctx).has(target.id),
            signalized: effective?.signalized.has(target.id) ?? junctionInfo.signalized,
            baseSignalized: junctionInfo.signalized,
            removal: removalCheck(target.id, junctionInfo.signalized, src.joined),
            programReset:
              state.working !== null && resetSignalJunctionIds(ctx, state.working).has(target.id),
            groupPhaseEdits:
              state.working !== null &&
              groupPhaseEditJunctionIds(ctx, state.working, target.id).length > 0,
          },
    stop: target.kind === 'stop' ? { route: src.route } : null,
    zonesLoaded,
    demandLoaded: zonesLoaded && state.demand.draft !== null,
    spin: src.spin,
  };
}
/**
 * Where the item is on the map as `[longitude, latitude]`, for anchoring a keyboard-opened menu:
 * the middle vertex of a road segment, the point of an intersection or bus stop, the middle stop
 * of a bus route (the vertex in the middle of its drawn line), the centroid of a zone, the middle
 * of a trip line. `null` when the item has no place in the loaded data.
 */
export function positionOf(
  state: EditorState,
  target: MenuTarget,
): readonly [number, number] | null {
  const area = state.area;
  if (area === null) return null;
  if (target.kind === 'edge') {
    const line = area.featureIndex.edges.find((e) => e.edgeId === target.id)?.coordinates;
    const p = line?.[Math.floor((line.length - 1) / 2)];
    return p === undefined ? null : [p[0], p[1]];
  }
  if (target.kind === 'junction' || target.kind === 'stop' || target.kind === 'route') {
    const stops = target.kind === 'route' ? (routeOf(state, target.id)?.stopIds ?? []) : null;
    const id = stops === null ? target.id : stops[Math.floor((stops.length - 1) / 2)];
    const f = id === undefined ? undefined : area.roads.features.find((x) => x.id === id);
    return f?.geometry.type === 'Point'
      ? [f.geometry.coordinates[0], f.geometry.coordinates[1]]
      : null;
  }
  const zoneSet = state.zones.zoneSet;
  if (zoneSet === null) return null;
  const centroid = (zoneId: string): readonly [number, number] | null => {
    const zone = zoneSet.features.find((z) => z.properties.zoneId === zoneId);
    if (zone === undefined) return null;
    const c = zoneCentroid(zone.geometry);
    return [c[0], c[1]];
  };
  if (target.kind === 'zone') return centroid(target.id);
  const ends = zonesOfLine(target.id);
  const from = ends === null ? null : centroid(ends[0]);
  const to = ends === null ? null : centroid(ends[1]);
  return from === null || to === null ? null : [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
}
