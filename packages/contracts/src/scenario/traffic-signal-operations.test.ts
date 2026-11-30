// DC-54: ADD_TRAFFIC_SIGNAL and REMOVE_TRAFFIC_SIGNAL examples (happy path, invalid input,
// fixture boundary). The property coverage is in the shared operation property tests.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkPatchSetReferences } from '../network/reference-checker.js';
import { OPERATION_TYPES, OperationSchema } from './operations.js';
import { operationTargetKey } from './operation-target.js';
import { PatchSetSchema } from './patch-set.js';

const fixture = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../fixtures/${path}`, import.meta.url), 'utf8'));

describe('DC-54 traffic signal operations', () => {
  it('lists seven operation types, the two new ones last', () => {
    expect(OPERATION_TYPES).toHaveLength(7);
    expect(OPERATION_TYPES.slice(-2)).toEqual(['ADD_TRAFFIC_SIGNAL', 'REMOVE_TRAFFIC_SIGNAL']);
  });

  it('parses both operations', () => {
    expect(
      OperationSchema.safeParse({ opId: 'op-1', type: 'ADD_TRAFFIC_SIGNAL', junctionId: 'j1' })
        .success,
    ).toBe(true);
    expect(
      OperationSchema.safeParse({ opId: 'op-1', type: 'REMOVE_TRAFFIC_SIGNAL', junctionId: 'j1' })
        .success,
    ).toBe(true);
  });

  it('rejects a missing junctionId and an undeclared field', () => {
    expect(OperationSchema.safeParse({ opId: 'op-1', type: 'ADD_TRAFFIC_SIGNAL' }).success).toBe(
      false,
    );
    expect(
      OperationSchema.safeParse({
        opId: 'op-1',
        type: 'REMOVE_TRAFFIC_SIGNAL',
        junctionId: 'j1',
        phaseId: 'p0',
      }).success,
    ).toBe(false);
  });

  it('gives ADD and REMOVE one target key per junction, distinct from the phase key', () => {
    const add = operationTargetKey({ opId: 'op-1', type: 'ADD_TRAFFIC_SIGNAL', junctionId: 'j1' });
    const remove = operationTargetKey({
      opId: 'op-2',
      type: 'REMOVE_TRAFFIC_SIGNAL',
      junctionId: 'j1',
    });
    const phase = operationTargetKey({
      opId: 'op-3',
      type: 'SET_SIGNAL_PHASE',
      junctionId: 'j1',
      phaseId: 'p0',
      durationSeconds: 30,
    });
    expect(add).toBe(remove);
    expect(add).not.toBe(phase);
  });

  it('accepts the valid fixture and rejects the conflicting one', () => {
    expect(
      PatchSetSchema.safeParse(fixture('valid/patch-set/1.1.0/traffic-signal-operations.json'))
        .success,
    ).toBe(true);
    expect(
      PatchSetSchema.safeParse(fixture('invalid/patch-set/conflicting-traffic-signal.json'))
        .success,
    ).toBe(false);
  });

  it('resolves ADD against junctionIds and REMOVE against signalized junctions', () => {
    const patchSet = PatchSetSchema.parse({
      schemaVersion: '1.0.0',
      baseNetworkRevisionId: 'net-a',
      operations: [
        { opId: 'op-1', type: 'ADD_TRAFFIC_SIGNAL', junctionId: 'plain' },
        { opId: 'op-2', type: 'ADD_TRAFFIC_SIGNAL', junctionId: 'ghost' },
        { opId: 'op-3', type: 'REMOVE_TRAFFIC_SIGNAL', junctionId: 'plain2' },
        { opId: 'op-4', type: 'REMOVE_TRAFFIC_SIGNAL', junctionId: 'sig' },
      ],
    });
    const errors = checkPatchSetReferences(patchSet, {
      networkRevisionId: 'net-a',
      edgeIds: [],
      junctionIds: ['plain', 'plain2', 'sig'],
      signalizedJunctionIds: [{ junctionId: 'sig', phaseIds: ['p0'] }],
      transitStopIds: [],
      transitRouteIds: [],
    } as never);
    expect(errors.map((e) => (e.code === 'UNKNOWN_REFERENCE' ? e.opId : e.code))).toEqual([
      'op-2',
      'op-3',
    ]);
  });
});
