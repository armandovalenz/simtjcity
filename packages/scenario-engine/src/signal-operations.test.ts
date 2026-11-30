// Feature: 2d-editor, Requirement 31: ADD_TRAFFIC_SIGNAL and REMOVE_TRAFFIC_SIGNAL (DC-56).
// Examples on the small network (junction b is signalized with phase-0 and phase-1; a and c are
// not), plus Property 59 against the independent reference model.
import type { PatchSet } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyEdit, type EditAction } from './edits.js';
import { applyPatchSet, baseEffectiveNetwork, effectiveNetworkKey } from './effective-network.js';
import { emptyHistory, record, redo, undo } from './history.js';
import { serializePatchSet } from './serialize.js';
import {
  arbEditSequence,
  arbNetworkContext,
  counterOpIds,
  emptyPatchSetFor,
  smallNetworkContext,
} from './testing/index.js';
import { referenceSignalized } from './testing/reference-model.js';
import { validatePatchSet } from './validate/index.js';

const ctx = smallNetworkContext();
const empty = emptyPatchSetFor(ctx);
const withOps = (...operations: Record<string, unknown>[]): unknown => ({
  ...empty,
  operations,
});
const add = (junctionId: string, opId = 'op-1') => ({
  opId,
  type: 'ADD_TRAFFIC_SIGNAL',
  junctionId,
});
const remove = (junctionId: string, opId = 'op-1') => ({
  opId,
  type: 'REMOVE_TRAFFIC_SIGNAL',
  junctionId,
});
const setPhase = (junctionId: string, opId = 'op-2', phaseId = 'phase-0') => ({
  opId,
  type: 'SET_SIGNAL_PHASE',
  junctionId,
  phaseId,
  durationSeconds: 25,
});
function run(current: PatchSet, ...actions: EditAction[]): PatchSet {
  const ids = counterOpIds('u');
  let state = current;
  for (const action of actions) {
    const result = applyEdit(ctx, state, action, ids);
    if (!result.ok) throw new Error(`unexpected rejection ${result.reason}`);
    state = result.patchSet;
  }
  return state;
}

describe('Feature: 2d-editor signal add and remove, effective network', () => {
  it('ADD makes the junction signalized with no known phases', () => {
    const eff = applyPatchSet(ctx, withOps(add('a')) as PatchSet);
    expect(eff.signalized.has('a')).toBe(true);
    expect(eff.phaseDurations.has('a')).toBe(false);
    expect(eff.signalized.has('b')).toBe(true);
  });
  it('REMOVE makes the junction unsignalized and drops its phases', () => {
    const eff = applyPatchSet(ctx, withOps(remove('b')) as PatchSet);
    expect(eff.signalized.has('b')).toBe(false);
    expect(eff.phaseDurations.has('b')).toBe(false);
  });
  it('the base network is unchanged by either operation', () => {
    const before = effectiveNetworkKey(baseEffectiveNetwork(ctx));
    applyPatchSet(ctx, withOps(add('a'), remove('b', 'op-2')) as PatchSet);
    expect(effectiveNetworkKey(baseEffectiveNetwork(ctx))).toBe(before);
  });
  it('an ADD or REMOVE that does not apply to the base is skipped', () => {
    const eff = applyPatchSet(ctx, withOps(add('b'), remove('a', 'op-2')) as PatchSet);
    expect(eff.signalized.has('b')).toBe(true);
    expect(eff.signalized.has('a')).toBe(false);
    expect(eff.phaseDurations.get('b')?.size).toBe(2);
  });
});

describe('Feature: 2d-editor signal add and remove, applyEdit', () => {
  it('addSignal on an unsignalized junction records ADD_TRAFFIC_SIGNAL and is idempotent', () => {
    const once = run(empty, { kind: 'addSignal', junctionId: 'a' });
    expect(once.operations).toEqual([
      { opId: 'op-u1', type: 'ADD_TRAFFIC_SIGNAL', junctionId: 'a' },
    ]);
    expect(run(once, { kind: 'addSignal', junctionId: 'a' })).toEqual(once);
  });
  it('removeSignal on a signalized junction drops that junction phase edits', () => {
    const edited = run(
      empty,
      { kind: 'setSignalPhase', junctionId: 'b', phaseId: 'phase-0', durationSeconds: 25 },
      { kind: 'setSignalPhase', junctionId: 'b', phaseId: 'phase-1', durationSeconds: 30 },
    );
    expect(edited.operations).toHaveLength(2);
    const removed = run(edited, { kind: 'removeSignal', junctionId: 'b' });
    expect(removed.operations.map((op) => op.type)).toEqual(['REMOVE_TRAFFIC_SIGNAL']);
    expect(validatePatchSet(removed, ctx)).toMatchObject({ valid: true });
  });
  it('removeSignal on a pending ADD cancels it, and addSignal on a pending REMOVE cancels it', () => {
    const added = run(empty, { kind: 'addSignal', junctionId: 'a' });
    expect(run(added, { kind: 'removeSignal', junctionId: 'a' }).operations).toEqual([]);
    const removed = run(empty, { kind: 'removeSignal', junctionId: 'b' });
    expect(run(removed, { kind: 'addSignal', junctionId: 'b' }).operations).toEqual([]);
  });
  it('rejects with the documented reasons and changes nothing', () => {
    const ids = counterOpIds('x');
    expect(applyEdit(ctx, empty, { kind: 'addSignal', junctionId: 'b' }, ids)).toEqual({
      ok: false,
      reason: 'ALREADY_SIGNALIZED',
    });
    expect(applyEdit(ctx, empty, { kind: 'removeSignal', junctionId: 'a' }, ids)).toEqual({
      ok: false,
      reason: 'NO_SIGNAL',
    });
    expect(applyEdit(ctx, empty, { kind: 'addSignal', junctionId: 'zz' }, ids)).toEqual({
      ok: false,
      reason: 'UNKNOWN_TARGET',
    });
    const removed = run(empty, { kind: 'removeSignal', junctionId: 'b' });
    expect(
      applyEdit(
        ctx,
        removed,
        { kind: 'setSignalPhase', junctionId: 'b', phaseId: 'phase-0', durationSeconds: 25 },
        ids,
      ),
    ).toEqual({ ok: false, reason: 'SIGNAL_REMOVED' });
    // Phases of an added signal are unknown, so they cannot be edited in the same patch set.
    const added = run(empty, { kind: 'addSignal', junctionId: 'a' });
    expect(
      applyEdit(
        ctx,
        added,
        { kind: 'setSignalPhase', junctionId: 'a', phaseId: 'phase-0', durationSeconds: 25 },
        ids,
      ),
    ).toEqual({ ok: false, reason: 'UNKNOWN_TARGET' });
  });
  it('undo of a removal restores the dropped phase edits exactly, and they stay re-applicable; redo returns', () => {
    const edited = run(empty, {
      kind: 'setSignalPhase',
      junctionId: 'b',
      phaseId: 'phase-0',
      durationSeconds: 25,
    });
    const removal = applyEdit(
      ctx,
      edited,
      { kind: 'removeSignal', junctionId: 'b' },
      counterOpIds('r'),
    );
    if (!removal.ok) throw new Error('removal rejected');
    const history = record(emptyHistory, edited);
    const undone = undo(history, removal.patchSet);
    expect(undone).not.toBeNull();
    if (undone === null) return;
    expect(undone.patchSet).toEqual(edited);
    expect(effectiveNetworkKey(applyPatchSet(ctx, undone.patchSet))).toBe(
      effectiveNetworkKey(applyPatchSet(ctx, edited)),
    );
    expect(applyPatchSet(ctx, undone.patchSet).phaseDurations.get('b')?.get('phase-0')).toBe(25);
    expect(validatePatchSet(undone.patchSet, ctx).valid).toBe(true);
    const redone = redo(undone.history, undone.patchSet);
    expect(redone?.patchSet).toEqual(removal.patchSet);
  });
});

describe('Feature: 2d-editor signal add and remove, validatePatchSet', () => {
  it('accepts an ADD on an unsignalized junction and a REMOVE on a signalized one', () => {
    expect(validatePatchSet(withOps(add('a')), ctx)).toMatchObject({ valid: true });
    expect(validatePatchSet(withOps(remove('b')), ctx)).toMatchObject({ valid: true });
  });
  it('ADD on a base signalized junction is INVALID_OPERATION_TARGET naming the junction', () => {
    const result = validatePatchSet(withOps(add('b')), ctx);
    expect(result.valid).toBe(false);
    expect(result.issues).toMatchObject([
      { code: 'INVALID_OPERATION_TARGET', severity: 'ERROR', opId: 'op-1', affectedIds: ['b'] },
    ]);
  });
  it('REMOVE on a base unsignalized junction is INVALID_OPERATION_TARGET naming the junction', () => {
    const result = validatePatchSet(withOps(remove('a')), ctx);
    expect(result.issues).toMatchObject([
      { code: 'INVALID_OPERATION_TARGET', opId: 'op-1', affectedIds: ['a'] },
    ]);
  });
  it('ADD or REMOVE on an unknown junction is UNKNOWN_REFERENCE', () => {
    for (const op of [add('zz'), remove('zz')]) {
      expect(validatePatchSet(withOps(op), ctx).issues).toMatchObject([
        { code: 'UNKNOWN_REFERENCE', opId: 'op-1', affectedIds: ['zz'] },
      ]);
    }
  });
  it('SET_SIGNAL_PHASE on a junction REMOVEd in the same patch set is CONFLICTING_OPERATIONS naming it', () => {
    const result = validatePatchSet(withOps(remove('b'), setPhase('b')), ctx);
    expect(result.valid).toBe(false);
    expect(result.issues).toMatchObject([
      {
        code: 'CONFLICTING_OPERATIONS',
        opId: 'op-2',
        relatedOpIds: ['op-1'],
        affectedIds: ['b'],
      },
    ]);
  });
  it('SET_SIGNAL_PHASE on a junction ADDed in the same patch set is INVALID_OPERATION_TARGET', () => {
    const result = validatePatchSet(withOps(add('a'), setPhase('a')), ctx);
    expect(result.issues).toMatchObject([
      { code: 'INVALID_OPERATION_TARGET', opId: 'op-2', affectedIds: ['a'] },
    ]);
    expect(result.issues[0]?.message).toContain('cannot be edited in the same patch set');
  });
  it('the cycle rule does not run on a removed junction, even with an out-of-range base cycle', () => {
    const long = smallNetworkContext([200, 200]);
    const removed = {
      ...emptyPatchSetFor(long),
      operations: [remove('b')],
    };
    expect(validatePatchSet(removed, long)).toEqual({ valid: true, issues: [], truncated: false });
  });
});

describe('Feature: 2d-editor', () => {
  it('Property 59: Signal add and remove follow the reference model and undo restores exactly (Validates: Requirements 31.1, 31.2, 31.3, 31.4, 31.5, 31.6, 31.7)', () => {
    fc.assert(
      fc.property(
        arbNetworkContext().chain((c) => arbEditSequence(c).map((actions) => ({ c, actions }))),
        ({ c, actions }) => {
          const ids = counterOpIds();
          let current = emptyPatchSetFor(c);
          let history = emptyHistory;
          for (const action of actions) {
            const result = applyEdit(c, current, action, ids);
            if (!result.ok) continue;
            history = record(history, current);
            const before = current;
            current = result.patchSet;
            const undone = undo(history, current);
            expect(undone === null ? null : serializePatchSet(undone.patchSet)).toBe(
              serializePatchSet(before),
            );
          }
          const effective = applyPatchSet(c, current);
          const model = referenceSignalized(c, current.operations);
          for (const [junctionId, signalized] of model) {
            expect(effective.signalized.has(junctionId), junctionId).toBe(signalized);
            // Phases are known exactly for signals of the base network that survive.
            const base = c.junctions.get(junctionId)?.signalized === true;
            expect(effective.phaseDurations.has(junctionId), junctionId).toBe(base && signalized);
          }
          // An editor-made patch set never trips the signal guards.
          const issues = validatePatchSet(current, c).issues;
          for (const issue of issues) {
            if (issue.code === 'CONFLICTING_OPERATIONS') {
              expect(issue.affectedIds).toHaveLength(2);
            }
          }
          expect(
            issues.some(
              (i) =>
                i.affectedIds.length === 1 &&
                c.junctions.has(i.affectedIds[0] ?? '') &&
                i.code === 'INVALID_OPERATION_TARGET',
            ),
          ).toBe(false);
        },
      ),
    );
  });
});
