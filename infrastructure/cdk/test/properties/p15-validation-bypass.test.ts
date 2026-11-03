// Feature: infrastructure-security, Property 15: The manifest validation step cannot be bypassed
//
// Property 15 (design "Correctness Properties"; Requirement 11.4): a path from
// the ECS-task step to a state that writes `SUCCEEDED` without first visiting
// the manifest-validation step is a bypass, and `findValidationBypass` detects
// exactly those bypasses. It returns such a path when one exists and `null`
// when none does.
//
// The reference oracle below re-derives the bypass condition from 11.4
// independently of the function under test. It brute-force enumerates every
// simple path (no repeated state) from the start state over a randomly
// generated state graph, and reports a bypass exactly when some simple path
// reaches a `SUCCEEDED` writer while never stepping onto the validator. The
// test then checks `findValidationBypass` against that oracle on two axes:
//   - presence agreement: the function returns a path iff the oracle finds one;
//   - path validity: any path the function returns is itself a genuine bypass
//     (starts at `from`, ends at a `SUCCEEDED` writer, never visits the
//     validator, uses only real edges, and repeats no state).
//
// Graphs are capped at 8 states so the brute-force enumeration of simple paths
// stays cheap. The generators assign random successor edges, a random subset of
// states that write `SUCCEEDED`, a random start state (sometimes absent,
// sometimes the validator itself) and a random validator, so every branch of
// the requirement — reachable writer, writer only past the validator, writer
// unreachable, start missing, start is the validator — is exercised.
//
// Validates: Requirements 11.4

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type AslState, findValidationBypass } from '../../lib/asl-check.js';

const SUCCEEDED = 'SUCCEEDED';
const MAX_STATES = 8;

/**
 * Independent brute-force oracle. Enumerates every simple path from `from`,
 * treating the validator as impassable (a bypass may never pass through it) and
 * edges to undefined names as dead ends that write nothing. Returns true iff
 * some simple path ends at a state that writes `SUCCEEDED`.
 *
 * This mirrors the requirement, not the implementation: it is a from-scratch
 * depth-first enumeration of acyclic walks, written only in terms of "reaches a
 * SUCCEEDED writer without visiting the validator".
 */
function bypassExistsReference(
  states: readonly AslState[],
  from: string,
  validator: string,
): boolean {
  const byName = new Map<string, AslState>();
  for (const s of states) byName.set(s.name, s);

  if (!byName.has(from) || from === validator) return false;

  const onPath = new Set<string>();

  function explore(current: string): boolean {
    if (current === validator) return false; // impassable
    const state = byName.get(current);
    if (state === undefined) return false; // dead-end edge to undefined state
    if (onPath.has(current)) return false; // simple paths only

    if (state.writes.includes(SUCCEEDED)) return true;

    onPath.add(current);
    for (const successor of state.next) {
      if (explore(successor)) {
        onPath.delete(current);
        return true;
      }
    }
    onPath.delete(current);
    return false;
  }

  return explore(from);
}

// A pool of up to MAX_STATES distinct state names.
const nameArb = fc.constantFrom('S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7');

/**
 * A random graph of 1..8 distinct states. Each state gets:
 *   - a random subset of the other names as successor edges (may include names
 *     not present in the graph, so dangling transitions are exercised);
 *   - a random `writes` list that either carries `SUCCEEDED` or does not (plus
 *     occasional unrelated statuses, which must never trigger a bypass).
 * Returns the state list plus a `from` and `validator` drawn from the name pool
 * (either may fall outside the actual state set).
 */
const scenarioArb = fc
  .uniqueArray(nameArb, { minLength: 1, maxLength: MAX_STATES })
  .chain((names) => {
    // Edge targets may point at any pool name, including ones not in `names`.
    const allNames = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'] as const;
    const edgesArb = fc.uniqueArray(fc.constantFrom(...allNames), {
      minLength: 0,
      maxLength: allNames.length,
    });
    const writesArb = fc
      .record({
        succeeds: fc.boolean(),
        others: fc.subarray(['FAILED', 'RUNNING', 'CANCELLED', 'FINALIZING']),
      })
      .map(({ succeeds, others }) => (succeeds ? [SUCCEEDED, ...others] : others));

    const statesArb = fc
      .tuple(...names.map(() => fc.tuple(edgesArb, writesArb)))
      .map((perState) =>
        perState.map(
          ([edges, writes], i): AslState => ({
            name: names[i] as string,
            next: edges,
            writes,
          }),
        ),
      );

    return fc.record({
      states: statesArb,
      from: fc.constantFrom(...allNames),
      validator: fc.constantFrom(...allNames),
    });
  });

describe('Feature: infrastructure-security', () => {
  it('Property 15: The manifest validation step cannot be bypassed (Validates: Requirements 11.4)', () => {
    fc.assert(
      fc.property(scenarioArb, ({ states, from, validator }) => {
        const result = findValidationBypass(states, from, validator);
        const oracleSaysBypass = bypassExistsReference(states, from, validator);

        // Presence agreement: a path is returned exactly when the brute-force
        // oracle finds a bypassing simple path.
        expect(result !== null).toBe(oracleSaysBypass);

        if (result !== null) {
          const byName = new Map(states.map((s) => [s.name, s]));
          const path: readonly string[] = result;

          // Starts at `from` and uses only defined states and real edges.
          expect(path[0]).toBe(from);
          path.forEach((nodeName, i) => {
            const state = byName.get(nodeName);
            expect(state).toBeDefined();
            if (i > 0) {
              const prev = byName.get(path[i - 1] as string);
              expect(prev?.next).toContain(nodeName);
            }
          });

          // Never visits the validator.
          expect(path).not.toContain(validator);

          // No repeated state (a simple path).
          expect(new Set(path).size).toBe(path.length);

          // Ends at a state that writes SUCCEEDED, and no earlier state does.
          const last = byName.get(path[path.length - 1] as string);
          expect(last?.writes).toContain(SUCCEEDED);
          path.slice(0, -1).forEach((nodeName) => {
            expect(byName.get(nodeName)?.writes).not.toContain(SUCCEEDED);
          });
        }
      }),
    );
  });
});
