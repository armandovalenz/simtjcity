// Context menu model (Requirement 32). Pure: no React, no DOM, no network. One function decides,
// from the item under the pointer and a plain snapshot of the session, which actions the menu lists
// and which of them are disabled, with the reason. The view and the action runner read only this.
//
// Disabled reasons are checked in one fixed order, so the menu always names the first thing the
// user has to change: permission, no scenario version, AI preview open, save in flight, outside the
// study area, then the rule of the engine for that action.
import type { Direction } from '@simtj/scenario-engine';
export type TargetKind = 'edge' | 'junction' | 'stop' | 'route' | 'zone' | 'desireLine';
export interface MenuTarget {
  readonly kind: TargetKind;
  readonly id: string;
}
export type ActionId =
  | 'reverse'
  | 'makeOneWay'
  | 'makeTwoWay'
  | 'addSignal'
  | 'restoreSignal'
  | 'editTiming'
  | 'removeSignal'
  | 'undoAddSignal'
  | 'editStop'
  | 'removeFromRoute'
  | 'editZone'
  | 'editLine'
  | 'showTrips'
  | 'askSpin'
  | 'zoomTo';
export type DisabledReason =
  | 'permission'
  | 'noScenario'
  | 'previewOpen'
  | 'saveInFlight'
  | 'outsideStudyArea'
  | 'twoWay'
  | 'joinedSignal'
  | 'signalReset'
  | 'tooFewStops'
  | 'notOnRoute'
  | 'zonesUnavailable'
  | 'demandUnavailable';
export interface MenuItem {
  readonly id: ActionId;
  readonly enabled: boolean;
  /** Present exactly when the item is disabled. */
  readonly reason: DisabledReason | null;
}
/** What the session allows right now, whatever the item is. */
export interface EditGate {
  /** `none` when no scenario version is open (Area_Mode), `readOnly` when the role cannot edit it. */
  readonly scenario: 'open' | 'none' | 'readOnly';
  readonly previewOpen: boolean;
  readonly saveInFlight: boolean;
}
export interface EdgeFacts {
  readonly inStudyArea: boolean;
  /** The direction in the Effective_Network. */
  readonly direction: Direction;
  readonly baseDirection: Direction;
}
export interface JunctionFacts {
  readonly inStudyArea: boolean;
  /** A signal in the Effective_Network. */
  readonly signalized: boolean;
  /** A signal in the network revision. */
  readonly baseSignalized: boolean;
  /** `removalCheck` of `map/signal-sharing.ts` for the base signal. */
  readonly removal: 'ok' | 'joined' | 'unknown';
  /** Another intersection that shares this signal's program is removed: the program is reset. */
  readonly programReset: boolean;
  /** An intersection that shares this signal's program has timing edits: removal would conflict. */
  readonly groupPhaseEdits: boolean;
}
export interface StopFacts {
  /** The route the Routes and Stops tools edit, or null. */
  readonly route: {
    readonly stopIds: readonly string[];
    /** A new route with fewer than 2 stops lives in the draft, where one stop is fine. */
    readonly isDraft: boolean;
  } | null;
}
export interface MenuInput {
  readonly target: MenuTarget;
  /** `Control_Permission_Map` answers by control ID (`session/control-permissions.ts`). */
  readonly availability: Readonly<Record<string, boolean>>;
  readonly gate: EditGate;
  readonly edge: EdgeFacts | null;
  readonly junction: JunctionFacts | null;
  readonly stop: StopFacts | null;
  readonly zonesLoaded: boolean;
  readonly demandLoaded: boolean;
  /** `useHelperCompose()` is not null. */
  readonly spin: boolean;
}
export interface MenuModel {
  readonly target: MenuTarget;
  readonly items: readonly MenuItem[];
}
const on = (id: ActionId): MenuItem => ({ id, enabled: true, reason: null });
const off = (id: ActionId, reason: DisabledReason): MenuItem => ({ id, enabled: false, reason });
const result = (id: ActionId, reason: DisabledReason | null): MenuItem =>
  reason === null ? on(id) : off(id, reason);
/** The direction "Make one-way" sets: the baseline one-way direction, else forward. */
export function oneWayTarget(base: Direction): Direction {
  return base === 'TWO_WAY' ? 'ONE_WAY_FORWARD' : base;
}
export function oppositeDirection(direction: Direction): Direction {
  if (direction === 'ONE_WAY_FORWARD') return 'ONE_WAY_REVERSE';
  if (direction === 'ONE_WAY_REVERSE') return 'ONE_WAY_FORWARD';
  return direction;
}
/** The first reason a scenario edit guarded by `control` is blocked, or null. */
function editReason(input: MenuInput, control: string): DisabledReason | null {
  if (input.gate.scenario === 'readOnly' || input.availability[control] !== true) {
    return 'permission';
  }
  if (input.gate.scenario === 'none') return 'noScenario';
  if (input.gate.previewOpen) return 'previewOpen';
  if (input.gate.saveInFlight) return 'saveInFlight';
  return null;
}
function edgeItems(input: MenuInput, facts: EdgeFacts): MenuItem[] {
  const area = (control: string): DisabledReason | null =>
    editReason(input, control) ?? (facts.inStudyArea ? null : 'outsideStudyArea');
  const twoWay = facts.direction === 'TWO_WAY';
  return [
    result('reverse', area('direction.reverse') ?? (twoWay ? 'twoWay' : null)),
    result(twoWay ? 'makeOneWay' : 'makeTwoWay', area('direction.set')),
  ];
}
function junctionItems(input: MenuInput, facts: JunctionFacts): MenuItem[] {
  const area = (control: string): DisabledReason | null =>
    editReason(input, control) ?? (facts.inStudyArea ? null : 'outsideStudyArea');
  if (!facts.signalized) {
    return [result(facts.baseSignalized ? 'restoreSignal' : 'addSignal', area('signal.add'))];
  }
  // A signal added in this draft has no program yet: removing it only cancels the addition.
  if (!facts.baseSignalized) return [result('undoAddSignal', area('signal.remove'))];
  return [
    result('editTiming', area('signal.setPhase') ?? (facts.programReset ? 'signalReset' : null)),
    result(
      'removeSignal',
      area('signal.remove') ?? (facts.groupPhaseEdits ? 'joinedSignal' : null),
    ),
  ];
}
function stopItems(input: MenuInput, facts: StopFacts): MenuItem[] {
  const route = facts.route;
  const removal =
    editReason(input, 'transit.edit') ??
    (route === null || !route.stopIds.includes(input.target.id)
      ? 'notOnRoute'
      : !route.isDraft && route.stopIds.length - 1 < 2
        ? 'tooFewStops'
        : null);
  return [
    result('editStop', editReason(input, 'transit.edit')),
    result('removeFromRoute', removal),
  ];
}
function zoneItems(input: MenuInput): MenuItem[] {
  const edit =
    input.availability['zones.name'] !== true
      ? 'permission'
      : input.zonesLoaded
        ? null
        : 'zonesUnavailable';
  return [
    result('editZone', edit),
    result('showTrips', input.demandLoaded ? null : 'demandUnavailable'),
  ];
}
function lineItems(input: MenuInput): MenuItem[] {
  const edit =
    input.availability['od.cells'] !== true
      ? 'permission'
      : input.demandLoaded
        ? null
        : 'demandUnavailable';
  return [
    result('editLine', edit),
    result('showTrips', input.demandLoaded ? null : 'demandUnavailable'),
  ];
}
/** A transit route line: edit it in the route editor (the same rule as the editor's own controls). */
function routeItems(input: MenuInput): MenuItem[] {
  return [result('editLine', editReason(input, 'transit.edit'))];
}
/** The menu for one item: its actions in order, then "Ask Spín" (when there is a bridge) and "Zoom to". */
export function deriveMenuItems(input: MenuInput): MenuModel {
  const { kind } = input.target;
  let items: MenuItem[] = [];
  if (kind === 'edge' && input.edge !== null) items = edgeItems(input, input.edge);
  else if (kind === 'junction' && input.junction !== null) {
    items = junctionItems(input, input.junction);
  } else if (kind === 'stop' && input.stop !== null) items = stopItems(input, input.stop);
  else if (kind === 'route') items = routeItems(input);
  else if (kind === 'zone') items = zoneItems(input);
  else if (kind === 'desireLine') items = lineItems(input);
  if (input.spin) items.push(on('askSpin'));
  if (kind === 'edge' || kind === 'junction' || kind === 'route') items.push(on('zoomTo'));
  return { target: input.target, items };
}
