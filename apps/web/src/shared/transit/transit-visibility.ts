// Pure derivations for the transit overlay: operator colors, visibility, map filters and the UI
// state reducer. No DOM and no MapLibre, so each is testable as a model.
import { compareCodeUnits } from './transit-data';

/** Okabe-Ito colorblind-safe set, plus a dark gray and a mid gray for the ninth operator. */
export const TRANSIT_PALETTE: readonly string[] = Object.freeze([
  '#E69F00',
  '#56B4E9',
  '#009E73',
  '#F0E442',
  '#0072B2',
  '#D55E00',
  '#CC79A7',
  '#333333',
  '#999999',
]);
export const TRANSIT_FALLBACK_COLOR = '#777777';

/**
 * Operator to color. The assignment depends only on the sorted operator names, never on which
 * operators are visible, so a color does not change when another operator is hidden.
 */
export function operatorColors(operators: readonly string[]): Record<string, string> {
  const sorted = [...new Set(operators)].sort(compareCodeUnits);
  const out: Record<string, string> = {};
  sorted.forEach((name, index) => {
    out[name] = TRANSIT_PALETTE[index % TRANSIT_PALETTE.length] ?? TRANSIT_FALLBACK_COLOR;
  });
  return out;
}

export interface TransitSelection {
  kind: 'route' | 'terminal';
  id: string;
  operator: string;
}

export interface TransitUiState {
  enabled: boolean;
  /** Sorted, unique operator names the user hid. Survives turning the layer off and on. */
  hiddenOperators: readonly string[];
  selection: TransitSelection | null;
}
export const INITIAL_TRANSIT_UI_STATE: TransitUiState = Object.freeze({
  enabled: false,
  hiddenOperators: Object.freeze<string[]>([]),
  selection: null,
});

export type TransitUiAction =
  | { type: 'setEnabled'; enabled: boolean }
  | { type: 'setOperatorVisible'; operator: string; visible: boolean }
  | { type: 'showAllOperators' }
  | { type: 'select'; selection: TransitSelection | null };

export function transitUiReducer(state: TransitUiState, action: TransitUiAction): TransitUiState {
  switch (action.type) {
    case 'setEnabled':
      if (action.enabled === state.enabled) return state;
      return {
        ...state,
        enabled: action.enabled,
        selection: action.enabled ? state.selection : null,
      };
    case 'setOperatorVisible': {
      const hidden = new Set(state.hiddenOperators);
      if (action.visible) hidden.delete(action.operator);
      else hidden.add(action.operator);
      const next = [...hidden].sort(compareCodeUnits);
      const selection =
        !action.visible && state.selection?.operator === action.operator ? null : state.selection;
      return { ...state, hiddenOperators: next, selection };
    }
    case 'showAllOperators':
      return { ...state, hiddenOperators: [] };
    case 'select': {
      if (action.selection === null) return { ...state, selection: null };
      if (!state.enabled) return state;
      if (state.hiddenOperators.includes(action.selection.operator)) return state;
      return { ...state, selection: action.selection };
    }
  }
}

export interface TransitVisibility {
  /** Layout visibility for every overlay layer. */
  layerVisibility: 'visible' | 'none';
  /** Operators in `operators` that are not hidden, in input order without duplicates. */
  visibleOperators: string[];
  /** MapLibre filter: a feature passes when its `operator` is in `visibleOperators`. */
  operatorFilter: unknown[];
}

export function deriveTransitVisibility(input: {
  enabled: boolean;
  operators: readonly string[];
  hiddenOperators: readonly string[];
}): TransitVisibility {
  const hidden = new Set(input.hiddenOperators);
  const seen = new Set<string>();
  const visibleOperators: string[] = [];
  for (const name of input.operators) {
    if (hidden.has(name) || seen.has(name)) continue;
    seen.add(name);
    visibleOperators.push(name);
  }
  return {
    layerVisibility: input.enabled ? 'visible' : 'none',
    visibleOperators,
    operatorFilter: ['in', ['get', 'operator'], ['literal', visibleOperators]],
  };
}

/** `match` expression for line and fill colors. */
export function colorMatchExpression(colors: Record<string, string>): unknown[] {
  const names = Object.keys(colors);
  if (names.length === 0) return ['literal', TRANSIT_FALLBACK_COLOR];
  const expression: unknown[] = ['match', ['get', 'operator']];
  for (const name of names) expression.push(name, colors[name]);
  expression.push(TRANSIT_FALLBACK_COLOR);
  return expression;
}
