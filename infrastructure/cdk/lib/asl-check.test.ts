import { describe, expect, it } from 'vitest';
import {
  type AslDefinition,
  type AslState,
  findValidationBypass,
  parseWrites,
  readAslStates,
} from './asl-check.js';

describe('findValidationBypass', () => {
  it('returns null for the gated happy-path machine (validation precedes SUCCEEDED)', () => {
    const states: AslState[] = [
      { name: 'SumoTask', next: ['RunFinalizer'], writes: [] },
      { name: 'RunFinalizer', next: ['Succeed'], writes: [] },
      { name: 'Succeed', next: [], writes: ['SUCCEEDED'] },
      { name: 'Fail', next: [], writes: ['FAILED'] },
    ];
    expect(findValidationBypass(states, 'SumoTask', 'RunFinalizer')).toBeNull();
  });

  it('returns a bypassing path when SUCCEEDED is reachable without the validator', () => {
    const states: AslState[] = [
      { name: 'SumoTask', next: ['Succeed', 'RunFinalizer'], writes: [] },
      { name: 'RunFinalizer', next: ['Succeed'], writes: [] },
      { name: 'Succeed', next: [], writes: ['SUCCEEDED'] },
    ];
    expect(findValidationBypass(states, 'SumoTask', 'RunFinalizer')).toEqual([
      'SumoTask',
      'Succeed',
    ]);
  });

  it('treats the validator as impassable so a path only through it is not a bypass', () => {
    const states: AslState[] = [
      { name: 'SumoTask', next: ['RunFinalizer'], writes: [] },
      { name: 'RunFinalizer', next: ['Succeed'], writes: [] },
      { name: 'Succeed', next: [], writes: ['SUCCEEDED'] },
    ];
    expect(findValidationBypass(states, 'SumoTask', 'RunFinalizer')).toBeNull();
  });

  it('returns null when from equals the validator', () => {
    const states: AslState[] = [
      { name: 'RunFinalizer', next: ['Succeed'], writes: ['SUCCEEDED'] },
      { name: 'Succeed', next: [], writes: ['SUCCEEDED'] },
    ];
    expect(findValidationBypass(states, 'RunFinalizer', 'RunFinalizer')).toBeNull();
  });

  it('returns null when the start state is absent', () => {
    const states: AslState[] = [{ name: 'Succeed', next: [], writes: ['SUCCEEDED'] }];
    expect(findValidationBypass(states, 'Missing', 'RunFinalizer')).toBeNull();
  });

  it('does not loop forever on a cycle that avoids the validator', () => {
    const states: AslState[] = [
      { name: 'A', next: ['B'], writes: [] },
      { name: 'B', next: ['A', 'C'], writes: [] },
      { name: 'C', next: [], writes: ['SUCCEEDED'] },
    ];
    expect(findValidationBypass(states, 'A', 'Validator')).toEqual(['A', 'B', 'C']);
  });

  it('finds a SUCCEEDED writer on a later branch via backtracking', () => {
    const states: AslState[] = [
      { name: 'Start', next: ['DeadEnd', 'Good'], writes: [] },
      { name: 'DeadEnd', next: [], writes: ['FAILED'] },
      { name: 'Good', next: [], writes: ['SUCCEEDED'] },
    ];
    expect(findValidationBypass(states, 'Start', 'Validator')).toEqual(['Start', 'Good']);
  });

  it('ignores edges to undefined states', () => {
    const states: AslState[] = [{ name: 'Start', next: ['Nowhere'], writes: [] }];
    expect(findValidationBypass(states, 'Start', 'Validator')).toBeNull();
  });
});

describe('parseWrites', () => {
  it('parses a comma-separated status list', () => {
    expect(parseWrites('simtj:writes=SUCCEEDED, FAILED')).toEqual(['SUCCEEDED', 'FAILED']);
  });

  it('parses a whitespace-separated status list', () => {
    expect(parseWrites('simtj:writes=SUCCEEDED FAILED')).toEqual(['SUCCEEDED', 'FAILED']);
  });

  it('yields no writes for a comment without the prefix', () => {
    expect(parseWrites('a human-readable comment')).toEqual([]);
  });

  it('yields no writes for an absent comment', () => {
    expect(parseWrites(undefined)).toEqual([]);
  });

  it('drops empty entries from trailing or doubled separators', () => {
    expect(parseWrites('simtj:writes=SUCCEEDED,')).toEqual(['SUCCEEDED']);
    expect(parseWrites('simtj:writes= , SUCCEEDED ,, ')).toEqual(['SUCCEEDED']);
  });
});

describe('readAslStates', () => {
  it('collects successors from Next, Catch, Choices and Default and writes from the Comment', () => {
    const definition: AslDefinition = {
      States: {
        SumoTask: {
          Comment: 'simtj:writes=',
          Next: 'RunFinalizer',
          Catch: [{ Next: 'FailHandler' }],
        },
        Decide: {
          Choices: [{ Next: 'RunFinalizer' }, { Next: 'FailHandler' }],
          Default: 'FailHandler',
        },
        RunFinalizer: { Comment: 'simtj:writes=SUCCEEDED', End: true },
        FailHandler: { Comment: 'simtj:writes=FAILED', End: true },
      },
    };

    const states = readAslStates(definition);
    const byName = new Map(states.map((s) => [s.name, s]));

    expect(byName.get('SumoTask')?.next).toEqual(['RunFinalizer', 'FailHandler']);
    expect(byName.get('SumoTask')?.writes).toEqual([]);
    expect(byName.get('Decide')?.next).toEqual(['RunFinalizer', 'FailHandler']);
    expect(byName.get('RunFinalizer')?.writes).toEqual(['SUCCEEDED']);
    expect(byName.get('FailHandler')?.writes).toEqual(['FAILED']);
  });

  it('de-duplicates repeated successor names', () => {
    const definition: AslDefinition = {
      States: {
        Decide: {
          Choices: [{ Next: 'Target' }, { Next: 'Target' }],
          Default: 'Target',
        },
        Target: { End: true },
      },
    };
    const states = readAslStates(definition);
    expect(states.find((s) => s.name === 'Decide')?.next).toEqual(['Target']);
  });

  it('round-trips into findValidationBypass: a definition whose validator gates SUCCEEDED has no bypass', () => {
    const definition: AslDefinition = {
      States: {
        SumoTask: { Next: 'RunFinalizer', Catch: [{ Next: 'FailHandler' }] },
        RunFinalizer: { Next: 'Succeed', Catch: [{ Next: 'FailHandler' }] },
        Succeed: { Comment: 'simtj:writes=SUCCEEDED', End: true },
        FailHandler: { Comment: 'simtj:writes=FAILED', End: true },
      },
    };
    const states = readAslStates(definition);
    expect(findValidationBypass(states, 'SumoTask', 'RunFinalizer')).toBeNull();
  });
});
