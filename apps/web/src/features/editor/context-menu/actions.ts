// What each context menu action does (Requirement 32). Every edit goes through the session's
// `edit` event, so it is validated, announced, counted by the unsaved guard and undoable like an
// edit made in the Inspector. Navigation actions reuse the editor's own focus and dialog
// mechanisms. Dependencies are injected so the mapping is testable without a map or a DOM.
import type { TransitRouteDef } from '@simtj/scenario-engine';
import type { EditorEvent } from '../session/events';
import type { EditorState } from '../session/editor-state';
import type { EditorTool } from '../panels/tool-context';
import type { RevealTarget } from '../setup/focus/setup-focus';
import {
  oneWayTarget,
  oppositeDirection,
  type ActionId,
  type MenuInput,
  type MenuTarget,
} from './menu-model';
import { SIGNAL_CONTROLS_ID, TRANSIT_EDITOR_ID } from './focus-ids';
import { targetOfState } from './menu-target';
export interface ActionDeps {
  readonly getState: () => EditorState;
  readonly dispatch: (event: EditorEvent) => void;
  readonly tool: EditorTool;
  readonly setTool: (tool: EditorTool) => void;
  /** The route being edited, and the editor's save for it (`useRouteActions`). */
  readonly route: TransitRouteDef | null;
  readonly saveRoute: (route: TransitRouteDef) => void;
  readonly compose: ((request: { text: string }) => void) | null;
  readonly zoomTo: (target: MenuTarget) => void;
  /** The Setup_Panel's "reveal and focus" (`useSetupFocus`) and its pending-focus reset. */
  readonly reveal: (target: RevealTarget) => void;
  readonly clearPendingFocus: () => void;
  /** Opens the "Advanced" section, which holds the zone and demand panels in a scenario version. */
  readonly revealAdvanced: () => void;
  /** Reopens the trips-on-the-map dialog on one line (the Back chip mechanism). */
  readonly openDesireDialog: (lineId: string) => void;
  /** Moves focus to an element once it has rendered. */
  readonly focusSoon: (id: string) => void;
  /** The user-facing name of an item, for announcements and the trip line selection. */
  readonly labelOf: (target: MenuTarget) => string;
  readonly announceKey: (key: 'zoomed' | 'spin', target: MenuTarget) => void;
  /**
   * Makes a bus route the chosen one (`setActiveRouteId`): the route editor shows it and Spín's
   * context carries it in `selectedTransitRouteIds`. Announces the choice.
   */
  readonly selectRoute: (routeId: string) => void;
}
/** What selecting an item needs: also used by a left click on the map with the Pointer tool. */
export type SelectDeps = Pick<ActionDeps, 'getState' | 'dispatch' | 'labelOf' | 'selectRoute'>;
export interface ActionResult {
  /** The action moved focus itself, so the menu must not return it to where it came from. */
  readonly movedFocus: boolean;
}
const STAYS: ActionResult = { movedFocus: false };
const MOVES: ActionResult = { movedFocus: true };
function isSelected(state: EditorState, target: MenuTarget): boolean {
  const current = targetOfState(state);
  return current !== null && current.kind === target.kind && current.id === target.id;
}
/** Selects the item through the session's own events, unless it already is the selection. */
export function selectTarget(deps: SelectDeps, target: MenuTarget): void {
  if (target.kind === 'route') {
    // A bus route is UI state of the tool context, not a session selection: the session's
    // selection is cleared so the Inspector and Spín's context name the route alone.
    if (deps.getState().selection !== null) deps.dispatch({ type: 'selectionCleared' });
    deps.selectRoute(target.id);
    return;
  }
  if (isSelected(deps.getState(), target)) return;
  if (target.kind === 'zone') {
    deps.dispatch({ type: 'zoneHighlighted', zoneId: target.id });
  } else if (target.kind === 'desireLine') {
    deps.dispatch({
      type: 'desireLineHighlighted',
      lineId: target.id,
      label: deps.labelOf(target),
    });
  } else {
    deps.dispatch({ type: 'select', selection: { kind: target.kind, id: target.id } });
  }
}
/**
 * Right-click selection: an item is selected before its menu opens, except a zone, whose selection
 * moves the camera to fit it (the menu would close under the pointer). Its action selects it.
 */
export function selectForMenu(deps: ActionDeps, target: MenuTarget): MenuTarget {
  if (target.kind === 'zone') return target;
  selectTarget(deps, target);
  if (target.kind === 'route') return target;
  return targetOfState(deps.getState()) ?? target;
}
/**
 * A left click with the Pointer tool on a map overlay (#308): select it, then show its data where
 * the editor already shows it. A bus route opens in the route editor (on screen with the Pointer
 * tool); a zone opens the places step that lists it; a trip line opens the trips step and the
 * trips-on-the-map dialog on its row, as "Show trips" does. Focus stays on the map.
 */
export function selectAndReveal(deps: ActionDeps, target: MenuTarget): void {
  selectTarget(deps, target);
  const inAreaMode = deps.getState().mode === 'area';
  if (target.kind === 'zone') {
    if (!inAreaMode) deps.revealAdvanced();
    deps.reveal({ step: 'places' });
  } else if (target.kind === 'desireLine') {
    if (!inAreaMode) deps.revealAdvanced();
    deps.reveal({ step: 'trips', tripsView: 'advanced' });
    deps.openDesireDialog(target.id);
  }
}
const TRIPS_FOCUS = 'field:tripVolume';
function revealTrips(deps: ActionDeps, focus: string | null): void {
  const inAreaMode = deps.getState().mode === 'area';
  if (!inAreaMode) deps.revealAdvanced();
  deps.reveal({
    step: 'trips',
    tripsView: 'advanced',
    ...(focus === null ? {} : { focus }),
  });
  // Outside Area_Mode no Setup_Panel consumes the request, so the request is dropped once the
  // dialog's card has seen it; the next request for the same target is then a new one.
  if (!inAreaMode) requestAnimationFrame(deps.clearPendingFocus);
}
export function runAction(
  id: ActionId,
  input: MenuInput,
  deps: ActionDeps,
  options: { readonly prompt?: string } = {},
): ActionResult {
  const { target } = input;
  const edit = (action: Extract<EditorEvent, { type: 'edit' }>['action']): ActionResult => {
    deps.dispatch({ type: 'edit', action });
    return STAYS;
  };
  switch (id) {
    case 'reverse':
      return input.edge === null
        ? STAYS
        : edit({
            kind: 'setDirection',
            edgeId: target.id,
            direction: oppositeDirection(input.edge.direction),
          });
    case 'makeOneWay':
      return input.edge === null
        ? STAYS
        : edit({
            kind: 'setDirection',
            edgeId: target.id,
            direction: oneWayTarget(input.edge.baseDirection),
          });
    case 'makeTwoWay':
      return edit({ kind: 'setDirection', edgeId: target.id, direction: 'TWO_WAY' });
    case 'addSignal':
    case 'restoreSignal':
      return edit({ kind: 'addSignal', junctionId: target.id });
    case 'removeSignal':
    case 'undoAddSignal':
      return edit({ kind: 'removeSignal', junctionId: target.id });
    case 'editTiming':
      selectTarget(deps, target);
      deps.focusSoon(SIGNAL_CONTROLS_ID);
      return MOVES;
    case 'editStop':
      selectTarget(deps, target);
      // The route editor is on screen in the pointer, Routes and Stops tools only.
      if (deps.tool !== 'pointer' && deps.tool !== 'routes' && deps.tool !== 'stops') {
        deps.setTool('stops');
      }
      deps.focusSoon(TRANSIT_EDITOR_ID);
      return MOVES;
    case 'removeFromRoute': {
      const route = deps.route;
      if (route === null) return STAYS;
      deps.saveRoute({ ...route, stopIds: route.stopIds.filter((stopId) => stopId !== target.id) });
      return STAYS;
    }
    case 'editZone':
      selectTarget(deps, target);
      if (deps.getState().mode !== 'area') deps.revealAdvanced();
      deps.reveal({ step: 'places', focus: `field:place:${target.id}` });
      if (deps.getState().mode !== 'area') requestAnimationFrame(deps.clearPendingFocus);
      return MOVES;
    case 'editLine':
      selectTarget(deps, target);
      if (target.kind === 'route') {
        // The route editor is on screen in the pointer, Routes and Stops tools only.
        if (deps.tool !== 'pointer' && deps.tool !== 'routes' && deps.tool !== 'stops') {
          deps.setTool('routes');
        }
        deps.focusSoon(TRANSIT_EDITOR_ID);
        return MOVES;
      }
      revealTrips(deps, TRIPS_FOCUS);
      return MOVES;
    case 'showTrips':
      selectTarget(deps, target);
      if (target.kind === 'desireLine') {
        if (deps.getState().mode !== 'area') deps.revealAdvanced();
        deps.reveal({ step: 'trips', tripsView: 'advanced' });
        deps.openDesireDialog(target.id);
      } else {
        revealTrips(deps, TRIPS_FOCUS);
      }
      return MOVES;
    case 'askSpin': {
      const text = options.prompt;
      if (deps.compose === null || text === undefined) return STAYS;
      // Selecting first puts the item into the context Spín receives with the question.
      selectTarget(deps, target);
      deps.compose({ text });
      deps.announceKey('spin', target);
      return MOVES;
    }
    case 'zoomTo':
      deps.zoomTo(target);
      deps.announceKey('zoomed', target);
      return STAYS;
  }
}
