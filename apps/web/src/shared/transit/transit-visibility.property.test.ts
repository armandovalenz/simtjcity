// Model-based properties of the pure transit visibility derivation (testing.md: a FOR ALL over UI
// state is tested against the derivation function, not the DOM). The shell design does not yet list
// these as numbered properties; the spec entry is requested in the PR notes.
// Validates: Requirement 10 (keyboard and screen reader operable controls) and product truthfulness
// rule "reference data is labeled".
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  deriveTransitVisibility,
  INITIAL_TRANSIT_UI_STATE,
  operatorColors,
  TRANSIT_PALETTE,
  transitUiReducer,
  type TransitUiAction,
  type TransitUiState,
} from './transit-visibility';

const operator = fc.constantFrom('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K');
const operators = fc.uniqueArray(operator, { maxLength: 11 });
const action: fc.Arbitrary<TransitUiAction> = fc.oneof(
  fc.boolean().map((enabled) => ({ type: 'setEnabled', enabled }) as const),
  fc
    .tuple(operator, fc.boolean())
    .map(([name, visible]) => ({ type: 'setOperatorVisible', operator: name, visible }) as const),
  fc.constant({ type: 'showAllOperators' } as const),
  fc.option(operator, { nil: null }).map(
    (name) =>
      ({
        type: 'select',
        selection:
          name === null ? null : { kind: 'route' as const, id: `id-${name}`, operator: name },
      }) as const,
  ),
);

/** Reference model: a plain set and two flags. */
function model(actions: TransitUiAction[]) {
  let enabled = false;
  const hidden = new Set<string>();
  let selected: { id: string; operator: string } | null = null;
  for (const a of actions) {
    if (a.type === 'setEnabled') {
      enabled = a.enabled;
      if (!enabled) selected = null;
    } else if (a.type === 'setOperatorVisible') {
      if (a.visible) hidden.delete(a.operator);
      else {
        hidden.add(a.operator);
        if (selected?.operator === a.operator) selected = null;
      }
    } else if (a.type === 'showAllOperators') hidden.clear();
    else if (a.selection === null) selected = null;
    else if (enabled && !hidden.has(a.selection.operator)) selected = a.selection;
  }
  return { enabled, hidden, selected };
}

describe('transit visibility (model-based)', () => {
  it('the reducer and the derivation agree with the set model', () => {
    fc.assert(
      fc.property(operators, fc.array(action, { maxLength: 30 }), (ops, actions) => {
        const state = actions.reduce<TransitUiState>(transitUiReducer, INITIAL_TRANSIT_UI_STATE);
        const expected = model(actions);
        expect(state.enabled).toBe(expected.enabled);
        expect(new Set(state.hiddenOperators)).toEqual(expected.hidden);
        expect(state.selection?.id ?? null).toBe(expected.selected?.id ?? null);
        const view = deriveTransitVisibility({
          enabled: state.enabled,
          operators: ops,
          hiddenOperators: state.hiddenOperators,
        });
        expect(view.layerVisibility).toBe(expected.enabled ? 'visible' : 'none');
        expect(view.visibleOperators).toEqual(ops.filter((o) => !expected.hidden.has(o)));
        // The filter admits exactly the visible operators.
        expect(view.operatorFilter).toEqual([
          'in',
          ['get', 'operator'],
          ['literal', view.visibleOperators],
        ]);
      }),
    );
  });

  it('starts off, with every operator visible and nothing selected', () => {
    expect(INITIAL_TRANSIT_UI_STATE).toEqual({
      enabled: false,
      hiddenOperators: [],
      selection: null,
    });
  });

  it('hidden operators survive turning the layer off and on', () => {
    fc.assert(
      fc.property(fc.array(operator, { maxLength: 6 }), (names) => {
        let state = transitUiReducer(INITIAL_TRANSIT_UI_STATE, {
          type: 'setEnabled',
          enabled: true,
        });
        for (const name of names) {
          state = transitUiReducer(state, {
            type: 'setOperatorVisible',
            operator: name,
            visible: false,
          });
        }
        const before = state.hiddenOperators;
        state = transitUiReducer(state, { type: 'setEnabled', enabled: false });
        state = transitUiReducer(state, { type: 'setEnabled', enabled: true });
        expect(state.hiddenOperators).toEqual(before);
      }),
    );
  });

  it('operator colors are deterministic, order independent and distinct up to the palette size', () => {
    fc.assert(
      fc.property(operators, (ops) => {
        const forward = operatorColors(ops);
        const reversed = operatorColors([...ops].reverse());
        expect(forward).toEqual(reversed);
        expect(Object.keys(forward).sort()).toEqual([...ops].sort());
        const used = Object.values(forward);
        if (ops.length <= TRANSIT_PALETTE.length) expect(new Set(used).size).toBe(ops.length);
        for (const color of used) expect(TRANSIT_PALETTE).toContain(color);
      }),
    );
  });
});
