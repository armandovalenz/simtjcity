// Feature: 2d-editor, Requirement 31: removing one signal of a joined group (several junctions
// sharing one `tlsId`). The runner regenerates the program of the remaining members and rejects a
// SET_SIGNAL_PHASE on them, so the engine reports CONFLICTING_OPERATIONS and the edit helpers
// refuse the conflicting combination. Property 61 checks the validation rule against a model.
import type { PatchSet } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyEdit, type EditAction } from './edits.js';
import { emptyHistory, record, redo, undo } from './history.js';
import type { JunctionInfo, NetworkContext } from './network-context.js';
import { withSignalPrograms } from './network-context.js';
import {
  groupPhaseEditJunctionIds,
  resetSignalJunctionIds,
  signalGroupMates,
} from './signal-groups.js';
import { counterOpIds, emptyPatchSetFor, smallNetworkContext } from './testing/index.js';
import { validatePatchSet } from './validate/index.js';

const IDS = ['a', 'b', 'c'] as const;
const phases = [
  { phaseId: 'phase-0', durationSeconds: 20 },
  { phaseId: 'phase-1', durationSeconds: 20 },
];
/** The small network with all three junctions signalized; `programs` is their tlsId (or none). */
function groupContext(programs: Readonly<Record<string, string | undefined>>): NetworkContext {
  const base = smallNetworkContext();
  const junctions = new Map<string, JunctionInfo>(
    IDS.map((id) => [id, { junctionId: id, signalized: true, phases }]),
  );
  const index = {
    ...base.index,
    signalizedJunctionIds: IDS.map((id) => ({ junctionId: id, phaseIds: ['phase-0', 'phase-1'] })),
  };
  const ctx: NetworkContext = { ...base, index, junctions };
  const entries = Object.entries(programs).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  return entries.length === 0 ? ctx : withSignalPrograms(ctx, new Map(entries));
}
const ctx = groupContext({ a: 'p', b: 'p', c: 'c' });
const empty = emptyPatchSetFor(ctx);
const remove = (junctionId: string, opId: string) => ({
  opId,
  type: 'REMOVE_TRAFFIC_SIGNAL' as const,
  junctionId,
});
const setPhase = (junctionId: string, opId: string) => ({
  opId,
  type: 'SET_SIGNAL_PHASE' as const,
  junctionId,
  phaseId: 'phase-0',
  durationSeconds: 25,
});
const patch = (...operations: PatchSet['operations'][number][]): PatchSet => ({
  ...empty,
  operations,
});
const act = (state: PatchSet, action: EditAction) =>
  applyEdit(ctx, state, action, counterOpIds('u'));

describe('Feature: 2d-editor joined signal removal (Requirement 31)', () => {
  it('group helpers know the mates only from the signal programs', () => {
    expect(signalGroupMates(ctx, 'a')).toEqual(['b']);
    expect(signalGroupMates(ctx, 'c')).toEqual([]);
    expect(signalGroupMates(groupContext({}), 'a')).toEqual([]);
    expect([...resetSignalJunctionIds(ctx, patch(remove('a', 'op-1')))]).toEqual(['b']);
    expect(resetSignalJunctionIds(ctx, patch(remove('a', 'op-1'), remove('b', 'op-2'))).size).toBe(
      0,
    );
    expect(groupPhaseEditJunctionIds(ctx, patch(setPhase('b', 'op-1')), 'a')).toEqual(['b']);
  });
  it('a phase edit at a remaining member is CONFLICTING_OPERATIONS naming both junctions', () => {
    const result = validatePatchSet(patch(remove('a', 'op-1'), setPhase('b', 'op-2')), ctx);
    expect(result.valid).toBe(false);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({
      code: 'CONFLICTING_OPERATIONS',
      opId: 'op-2',
      relatedOpIds: ['op-1'],
      affectedIds: ['b', 'a'],
    });
  });
  it('a phase edit in another group, or removing alone, is valid', () => {
    expect(validatePatchSet(patch(remove('a', 'op-1'), setPhase('c', 'op-2')), ctx).valid).toBe(
      true,
    );
    expect(validatePatchSet(patch(remove('a', 'op-1')), ctx).valid).toBe(true);
  });
  it('without signal programs nothing is guessed', () => {
    const unknown = groupContext({});
    expect(validatePatchSet(patch(remove('a', 'op-1'), setPhase('b', 'op-2')), unknown).valid).toBe(
      true,
    );
  });
  it('removeSignal is refused while a group mate has phase edits, and allowed without', () => {
    const edited = patch(setPhase('b', 'op-1'));
    expect(act(edited, { kind: 'removeSignal', junctionId: 'a' })).toEqual({
      ok: false,
      reason: 'GROUP_PHASES_PENDING',
    });
    const done = act(empty, { kind: 'removeSignal', junctionId: 'a' });
    expect(done.ok && done.patchSet.operations.map((o) => o.type)).toEqual([
      'REMOVE_TRAFFIC_SIGNAL',
    ]);
  });
  it('setSignalPhase is refused at a member whose group mate is removed, like SIGNAL_REMOVED', () => {
    const removed = patch(remove('a', 'op-1'));
    expect(
      act(removed, {
        kind: 'setSignalPhase',
        junctionId: 'b',
        phaseId: 'phase-0',
        durationSeconds: 25,
      }),
    ).toEqual({ ok: false, reason: 'SIGNAL_PROGRAM_RESET' });
    expect(
      act(removed, {
        kind: 'setSignalPhase',
        junctionId: 'a',
        phaseId: 'phase-0',
        durationSeconds: 25,
      }),
    ).toEqual({ ok: false, reason: 'SIGNAL_REMOVED' });
    const other = act(removed, {
      kind: 'setSignalPhase',
      junctionId: 'c',
      phaseId: 'phase-0',
      durationSeconds: 25,
    });
    expect(other.ok).toBe(true);
  });
  it('undo and redo of a joined removal restore the exact patch sets', () => {
    const own = patch(setPhase('a', 'op-9'));
    const removed = act(own, { kind: 'removeSignal', junctionId: 'a' });
    if (!removed.ok) throw new Error('expected removal');
    expect(removed.patchSet.operations.map((o) => o.type)).toEqual(['REMOVE_TRAFFIC_SIGNAL']);
    const history = record(emptyHistory, own);
    const undone = undo(history, removed.patchSet);
    if (undone === null) throw new Error('expected undo');
    expect(undone.patchSet).toEqual(own);
    expect(redo(undone.history, undone.patchSet)?.patchSet).toEqual(removed.patchSet);
  });
  it('Property 61: a phase edit conflicts exactly when its junction or a group mate is removed (Validates: Requirements 31.9)', () => {
    const program = fc.constantFrom<string | undefined>('p', 'q', undefined);
    fc.assert(
      fc.property(
        fc.record({ a: program, b: program, c: program }),
        fc.subarray([...IDS]),
        fc.subarray([...IDS]),
        (programs, removals, edits) => {
          const context = groupContext(programs);
          const operations = [
            ...removals.map((id) => remove(id, `op-r-${id}`)),
            ...edits.map((id) => setPhase(id, `op-e-${id}`)),
          ];
          const result = validatePatchSet({ ...emptyPatchSetFor(context), operations }, context);
          const removedSet = new Set<string>(removals);
          const expected = edits
            .filter((id) => {
              if (removedSet.has(id)) return true;
              const own = programs[id];
              return (
                own !== undefined &&
                IDS.some(
                  (other) => other !== id && removedSet.has(other) && programs[other] === own,
                )
              );
            })
            .map((id) => `op-e-${id}`)
            .sort();
          const found = result.issues
            .filter((issue) => issue.code === 'CONFLICTING_OPERATIONS')
            .map((issue) => issue.opId)
            .sort();
          expect(found).toEqual(expected);
          expect(result.valid).toBe(expected.length === 0);
        },
      ),
    );
  });
});
