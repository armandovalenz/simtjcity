import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { setupInputs } from './arbitraries';
import { EMPTY_SETUP_INPUTS, deriveSetupProgress, type SetupInputs } from './derive-setup-progress';
import { MAX_TODO_ITEMS, deriveTodoList, todoEmptyKey, todoTarget } from './todo-list';
const todo = (i: SetupInputs) => deriveTodoList(deriveSetupProgress(i), i);
const out = (id: string) => ({
  zoneId: id,
  name: `Place ${id}`,
  usesAsOrigin: true,
  usesAsDestination: true,
  entranceCount: 0,
  exitCount: 0,
});
const base: SetupInputs = {
  ...EMPTY_SETUP_INPUTS,
  areaStatus: 'READY',
  zoneSetReady: true,
  zoneSetRevisionId: 'zones-a',
  internalZoneCount: 1,
  totalZoneCount: 4,
  draftFingerprint: 'fp-1',
};
const builtFrom = (zones: string, fp: string) => ({
  kind: 'succeeded' as const,
  zoneSetRevisionId: zones,
  draftFingerprint: fp,
});
describe('deriveTodoList', () => {
  it('a blank area asks only for the area, because later steps are blocked', () => {
    expect(todo(EMPTY_SETUP_INPUTS).map((t) => [t.step, t.field])).toEqual([['area', 'box']]);
  });
  it('asks for the first place when the area is ready and no place exists', () => {
    const items = todo({ ...EMPTY_SETUP_INPUTS, areaStatus: 'READY' });
    expect(items.map((t) => t.textKey)).toEqual(['editor.setup.todo.places']);
  });
  it('lists entrance and exit gaps by place, capped at three, in input order', () => {
    const items = todo({ ...base, surrounding: [out('a'), out('b'), out('c')] });
    expect(items).toHaveLength(MAX_TODO_ITEMS);
    expect(items.map((t) => t.id)).toEqual(['entrance:a', 'exit:a', 'entrance:b']);
    expect(items[0]?.textParams).toEqual({ zoneName: 'Place a' });
  });
  it('trips: asks for volumes, or for fixing errors when the draft has errors', () => {
    const entered = { ...base, draftCellCount: 2 };
    expect(todo(entered).map((t) => t.textKey)).toEqual(['editor.setup.todo.trips']);
    expect(todo({ ...entered, draftHasErrors: true }).map((t) => t.textKey)).toEqual([
      'editor.setup.todo.tripsErrors',
    ]);
  });
  it('build and create items, and a stale build asks to build again', () => {
    const trips = { ...base, positiveCellCount: 1, draftCellCount: 1, totalTrips: 10 };
    expect(todo(trips).map((t) => t.textKey)).toEqual(['editor.setup.todo.build']);
    const stale = { ...trips, build: builtFrom('zones-b', 'fp-1') };
    expect(todo(stale).map((t) => t.textKey)).toEqual(['editor.setup.todo.buildStale']);
    const built = { ...trips, build: builtFrom('zones-a', 'fp-1') };
    // Creating cannot be sent from the browser yet (G-03): the item says so instead of "create it".
    expect(todo(built).map((t) => t.textKey)).toEqual(['editor.setup.todo.createUnavailable']);
    expect(todo({ ...built, createAvailable: true }).map((t) => t.textKey)).toEqual([
      'editor.setup.todo.create',
    ]);
  });
  it('items about one place target that place by zone ID; others target their field', () => {
    const items = todo({ ...base, surrounding: [out('a')] });
    expect(items.map(todoTarget).slice(0, 2)).toEqual(['entrance:a', 'exit:a']);
    expect(todo(EMPTY_SETUP_INPUTS).map(todoTarget)).toEqual(['box']);
    const errors = { ...base, draftCellCount: 1, draftHasErrors: true };
    expect(todo(errors).map(todoTarget)).toEqual(['tripErrors']);
    expect(todo({ ...base, draftCellCount: 1 }).map(todoTarget)).toEqual(['tripVolume']);
  });
  it('is empty when everything is done, with the area or edit sentence', () => {
    const done = {
      ...base,
      positiveCellCount: 1,
      draftCellCount: 1,
      build: builtFrom('zones-a', 'fp-1'),
      scenarioExists: true,
    };
    expect(todo(done)).toEqual([]);
    expect(todoEmptyKey('area')).toBe('editor.setup.todo.readyArea');
    expect(todoEmptyKey('edit')).toBe('editor.setup.todo.readyEdit');
  });
  it('never exceeds three items and keeps the fixed step order (any state)', () => {
    const order = ['area', 'places', 'entrances', 'trips', 'build', 'create'];
    fc.assert(
      fc.property(setupInputs, (inputs) => {
        const items = todo(inputs);
        expect(items.length).toBeLessThanOrEqual(MAX_TODO_ITEMS);
        const idx = items.map((t) => order.indexOf(t.step));
        expect(idx).toEqual([...idx].sort((a, b) => a - b));
      }),
    );
  });
  it('a direction mismatch is a To do item naming the place and direction, and Build stays blocked', () => {
    const inputs: SetupInputs = {
      ...base,
      surrounding: [{ ...out('a'), entranceCount: 1, exitCount: 0 }],
      positiveCellCount: 1,
      draftCellCount: 1,
      totalTrips: 100,
      draftFingerprint: 'fp-1',
    };
    const progress = deriveSetupProgress(inputs);
    expect(progress.steps.map((s) => s.status)).toEqual([
      'done',
      'done',
      'done',
      'done',
      'blocked',
      'blocked',
    ]);
    const items = deriveTodoList(progress, inputs);
    expect(items).toEqual([
      expect.objectContaining({
        id: 'exit:a',
        step: 'entrances',
        field: 'exit',
        textKey: 'editor.setup.todo.exitMissing',
        textParams: { zoneName: 'Place a' },
        zoneId: 'a',
      }),
    ]);
    // Marking the missing exit clears the item and unblocks Build.
    const fixed = { ...inputs, surrounding: [{ ...out('a'), entranceCount: 1, exitCount: 1 }] };
    expect(deriveTodoList(deriveSetupProgress(fixed), fixed).map((t) => t.step)).toEqual(['build']);
  });
});
