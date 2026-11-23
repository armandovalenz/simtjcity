// Pure lookups for the selected route or terminal and the picker options.
import {
  compareCodeUnits,
  type TransitRouteProperties,
  type TransitTerminalProperties,
} from './transit-data';
import type { TransitCatalogData } from './use-transit-catalog';
import type { TransitSelection } from './transit-visibility';

export type SelectedTransitItem =
  | { kind: 'route'; properties: TransitRouteProperties }
  | { kind: 'terminal'; properties: TransitTerminalProperties };

export function findSelected(
  data: TransitCatalogData | null,
  selection: TransitSelection | null,
): SelectedTransitItem | null {
  if (data === null || selection === null) return null;
  if (selection.kind === 'route') {
    const hit = data.routes.features.find((f) => f.properties.routeId === selection.id);
    return hit === undefined ? null : { kind: 'route', properties: hit.properties };
  }
  const hit = data.terminals?.features.find((f) => f.properties.terminalId === selection.id);
  return hit === undefined ? null : { kind: 'terminal', properties: hit.properties };
}

export interface PickerOption {
  value: string;
  name: string;
}
export interface PickerGroup {
  operator: string;
  routes: PickerOption[];
}

/** Routes of visible operators, grouped by operator, one entry per `routeId`. */
export function routePickerGroups(
  data: TransitCatalogData,
  visibleOperators: readonly string[],
): PickerGroup[] {
  const visible = new Set(visibleOperators);
  const byOperator = new Map<string, Map<string, string>>();
  for (const { properties } of data.routes.features) {
    if (!visible.has(properties.operator)) continue;
    const group = byOperator.get(properties.operator) ?? new Map<string, string>();
    group.set(properties.routeId, properties.name);
    byOperator.set(properties.operator, group);
  }
  return [...byOperator.keys()].sort(compareCodeUnits).map((operator) => ({
    operator,
    routes: [...(byOperator.get(operator) ?? new Map<string, string>())]
      .map(([id, name]) => ({ value: `route:${id}`, name }))
      .sort((a, b) => compareCodeUnits(a.name, b.name) || compareCodeUnits(a.value, b.value)),
  }));
}

export function terminalPickerOptions(
  data: TransitCatalogData,
  visibleOperators: readonly string[],
): PickerOption[] {
  const visible = new Set(visibleOperators);
  const seen = new Map<string, string>();
  for (const { properties } of data.terminals?.features ?? []) {
    if (visible.has(properties.operator)) seen.set(properties.terminalId, properties.name);
  }
  return [...seen]
    .map(([id, name]) => ({ value: `terminal:${id}`, name }))
    .sort((a, b) => compareCodeUnits(a.name, b.name) || compareCodeUnits(a.value, b.value));
}

/** Parses a picker value back to a selection, resolving the operator from the data. */
export function selectionFromPickerValue(
  data: TransitCatalogData,
  value: string,
): TransitSelection | null {
  const colon = value.indexOf(':');
  if (colon < 0) return null;
  const kind = value.slice(0, colon);
  const id = value.slice(colon + 1);
  if (kind === 'route') {
    const hit = data.routes.features.find((f) => f.properties.routeId === id);
    return hit === undefined ? null : { kind: 'route', id, operator: hit.properties.operator };
  }
  if (kind === 'terminal') {
    const hit = data.terminals?.features.find((f) => f.properties.terminalId === id);
    return hit === undefined ? null : { kind: 'terminal', id, operator: hit.properties.operator };
  }
  return null;
}

export function pickerValue(selection: TransitSelection | null): string {
  return selection === null ? '' : `${selection.kind}:${selection.id}`;
}
