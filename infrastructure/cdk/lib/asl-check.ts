/**
 * Pure checker for the Simulation_Stack manifest-validation gate.
 *
 * Requirement 11.4: a successful ECS task step is routed to a manifest
 * validation step before any step writes status `SUCCEEDED`, and if a path
 * exists from the ECS task step to a `SUCCEEDED` write that skips the manifest
 * validation step, the assertion test fails. `findValidationBypass` is that
 * assertion: it searches the state graph for such a bypassing path.
 *
 * The graph comes from an Amazon States Language (ASL) definition. Rather than
 * depend on CDK at this layer, the reader (`readAslStates`) walks a plain
 * definition object: each state's successors are the union of `Next`,
 * `Catch[].Next`, `Choices[].Next` and `Default`, and each state's `writes`
 * are parsed from a `Comment` string of the form
 * `simtj:writes=<comma or space separated status list>`. The design notes that
 * `RunFinalizer` is the only state allowed to write `SUCCEEDED`; the check does
 * not assume which state that is — it only follows the declared writes.
 */

/**
 * A run status appearing in a `simtj:writes=` comment. The gate only reasons
 * about `SUCCEEDED`; `FAILED` and the other lifecycle statuses are documented
 * for the reader but carried as free-form strings, since the comment is
 * author-written and the check must not silently drop an unrecognised status.
 */
export type RunStatusWrite = string;

/** A single state reduced to the graph model the bypass check reasons over. */
export interface AslState {
  /** The state's name, unique within the machine. */
  name: string;
  /** Names of every successor state (Next, Catch, Choices, Default), de-duplicated. */
  next: string[];
  /** Run statuses this state writes, taken from its `simtj:writes=` Comment. */
  writes: readonly RunStatusWrite[];
}

/** The only status the bypass gate treats specially (design: RunFinalizer, 11.4). */
const SUCCEEDED_STATUS = 'SUCCEEDED';

/**
 * Find a path from `from` to a state that writes `SUCCEEDED` without visiting
 * the `validator` state. Returns the bypassing path as a list of state names
 * (starting at `from`, ending at the `SUCCEEDED`-writing state), or `null` when
 * no such path exists.
 *
 * Semantics (Property 15): the result is a path exactly when a brute-force
 * enumeration of simple paths finds one from `from` to a `SUCCEEDED` writer
 * that never passes through `validator`, and any returned path is such a path.
 *
 * The search is over simple paths (no repeated state), which is sufficient:
 * if a bypassing walk exists, a simple bypassing path exists, because removing
 * a cycle from a walk that avoids `validator` still avoids `validator`. The
 * `validator` is treated as impassable — the search never steps onto it — so
 * any path found is guaranteed to skip validation. A state that both writes
 * `SUCCEEDED` and is the `validator` cannot end a bypassing path, since the
 * search never reaches `validator`.
 */
export function findValidationBypass(
  states: readonly AslState[],
  from: string,
  validator: string,
): string[] | null {
  const byName = new Map<string, AslState>();
  for (const state of states) byName.set(state.name, state);

  // The start state is absent, or it is the validator itself: no path leaves
  // the start without immediately being the validator, so nothing to bypass.
  if (!byName.has(from) || from === validator) return null;

  const visited = new Set<string>();

  function walk(current: string): string[] | null {
    // Never step onto the validator: a path through it is not a bypass.
    if (current === validator) return null;

    const state = byName.get(current);
    // An edge to a name with no state definition is a dead end, not a write.
    if (state === undefined) return null;

    if (visited.has(current)) return null;
    visited.add(current);

    if (state.writes.includes(SUCCEEDED_STATUS)) {
      return [current];
    }

    for (const successor of state.next) {
      const tail = walk(successor);
      if (tail !== null) return [current, ...tail];
    }

    // Backtrack so this state can appear on a different branch's path.
    visited.delete(current);
    return null;
  }

  return walk(from);
}

/** A minimal structural view of an ASL definition; unknown fields are ignored. */
export interface AslDefinition {
  States: Record<string, AslStateDefinition>;
}

/** The ASL fields the reader consults; every other field is ignored. */
export interface AslStateDefinition {
  Comment?: string;
  Next?: string;
  Default?: string;
  End?: boolean;
  Catch?: ReadonlyArray<{ Next?: string }>;
  Choices?: ReadonlyArray<{ Next?: string }>;
  [key: string]: unknown;
}

/** Prefix that marks a `Comment` carrying the write declaration. */
const WRITES_PREFIX = 'simtj:writes=';

/**
 * Parse the write list from a state's `Comment`. A comment of the form
 * `simtj:writes=SUCCEEDED, FAILED` yields `['SUCCEEDED', 'FAILED']`. Statuses
 * are separated by commas or whitespace; empty entries are dropped. A comment
 * without the prefix, or an absent comment, yields no writes.
 */
export function parseWrites(comment: string | undefined): string[] {
  if (comment === undefined) return [];
  const trimmed = comment.trim();
  if (!trimmed.startsWith(WRITES_PREFIX)) return [];
  return trimmed
    .slice(WRITES_PREFIX.length)
    .split(/[\s,]+/)
    .filter((token) => token.length > 0);
}

/**
 * Turn an ASL state machine definition into the `AslState[]` graph model.
 *
 * Each state's successors are the union, in a stable order, of `Next`,
 * `Catch[].Next`, `Choices[].Next` and `Default`, de-duplicated. Each state's
 * `writes` come from its `simtj:writes=` `Comment`. Successor names that are
 * not defined states are still kept as edges (so a dangling transition is
 * visible), but they contribute no writes.
 */
export function readAslStates(definition: AslDefinition): AslState[] {
  const states: AslState[] = [];

  for (const [name, state] of Object.entries(definition.States)) {
    const next: string[] = [];
    const seen = new Set<string>();
    const add = (target: string | undefined): void => {
      if (target === undefined || seen.has(target)) return;
      seen.add(target);
      next.push(target);
    };

    add(state.Next);
    for (const entry of state.Catch ?? []) add(entry.Next);
    for (const choice of state.Choices ?? []) add(choice.Next);
    add(state.Default);

    states.push({ name, next, writes: parseWrites(state.Comment) });
  }

  return states;
}
