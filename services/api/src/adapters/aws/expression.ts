import type { Condition } from '../../ports/types.js';

/** The TTL attribute of both tables (Idempotency_Record, Project_Deletion_Record). */
export const TTL_ATTRIBUTE = 'expiresAt';

/** The attribute name that the no-op `REMOVE` of an empty update targets (never written). */
const NOOP_ATTRIBUTE = 'simtjNoopNeverSet';

/**
 * Collects `ExpressionAttributeNames` and `ExpressionAttributeValues` for one
 * DynamoDB command. Names and values get unique placeholders, so a condition and
 * an update expression in one command never collide.
 */
export class ExpressionBuilder {
  private readonly names = new Map<string, string>();
  private readonly values = new Map<string, unknown>();
  private valueCounter = 0;

  /** `#n0`-style placeholder for an attribute name (reused for repeats). */
  name(attribute: string): string {
    const existing = this.names.get(attribute);
    if (existing !== undefined) return existing;
    const placeholder = `#n${String(this.names.size)}`;
    this.names.set(attribute, placeholder);
    return placeholder;
  }

  /** `:v0`-style placeholder for a value. */
  value(value: unknown): string {
    if (value === undefined) throw new TypeError('ValidationException: undefined attribute value');
    const placeholder = `:v${String(this.valueCounter)}`;
    this.valueCounter += 1;
    this.values.set(placeholder, value);
    return placeholder;
  }

  /** The two maps for a command input; each key is present only when non-empty. */
  attributes(): {
    ExpressionAttributeNames?: Record<string, string>;
    ExpressionAttributeValues?: Record<string, unknown>;
  } {
    return {
      ...(this.names.size === 0
        ? {}
        : {
            ExpressionAttributeNames: Object.fromEntries(
              [...this.names].map(([attribute, placeholder]) => [placeholder, attribute]),
            ),
          }),
      ...(this.values.size === 0
        ? {}
        : { ExpressionAttributeValues: Object.fromEntries(this.values) }),
    };
  }
}

/** Always-true and always-false expressions, for empty `and` / `or` and empty `in`. */
function constant(b: ExpressionBuilder, result: boolean): string {
  const key = b.name('PK');
  return result
    ? `(attribute_exists(${key}) OR attribute_not_exists(${key}))`
    : `(attribute_exists(${key}) AND attribute_not_exists(${key}))`;
}

/**
 * Translates a `Condition` to a ConditionExpression fragment. `and` and `or`
 * join their parenthesized operands: `(c1) OR (c2)`. `lessThan` is
 * `attr < :v`, which DynamoDB evaluates false for an absent or non-number attribute.
 */
export function compileCondition(cond: Condition, b: ExpressionBuilder): string {
  switch (cond.kind) {
    case 'attributeNotExists':
      return `attribute_not_exists(${b.name(cond.attribute)})`;
    case 'attributeExists':
      return `attribute_exists(${b.name(cond.attribute)})`;
    case 'equals':
      // Map and list values compare by document equality, e.g. `reserved`.
      return `${b.name(cond.attribute)} = ${b.value(cond.value)}`;
    case 'in':
      if (cond.values.length === 0) return constant(b, false);
      return `${b.name(cond.attribute)} IN (${cond.values.map((v) => b.value(v)).join(', ')})`;
    case 'lessThan':
      return `${b.name(cond.attribute)} < ${b.value(cond.value)}`;
    case 'and':
      if (cond.conditions.length === 0) return constant(b, true);
      return cond.conditions.map((c) => `(${compileCondition(c, b)})`).join(' AND ');
    case 'or':
      if (cond.conditions.length === 0) return constant(b, false);
      return cond.conditions.map((c) => `(${compileCondition(c, b)})`).join(' OR ');
  }
}

/** The condition evaluated against an absent item. */
export function holdsOnAbsentItem(cond: Condition): boolean {
  switch (cond.kind) {
    case 'attributeNotExists':
      return true;
    case 'attributeExists':
    case 'equals':
    case 'in':
    case 'lessThan':
      return false;
    case 'and':
      return cond.conditions.every(holdsOnAbsentItem);
    case 'or':
      return cond.conditions.some(holdsOnAbsentItem);
  }
}

/**
 * Compiles a condition with TTL-as-absent semantics, the same as the memory
 * adapter. DynamoDB deletes expired items lazily (up to 48 hours late), so an
 * expired item may still exist. The result is: when the item is expired
 * (`expiresAt < :now`), the condition is evaluated as for an absent item;
 * otherwise as written.
 *
 *   (NOT (#ttl < :now) AND (cond)) [OR (#ttl < :now)]
 *
 * The trailing branch is added only when the condition holds on an absent item.
 */
export function compileConditionWithTtl(
  cond: Condition,
  b: ExpressionBuilder,
  nowEpochSeconds: number,
): string {
  const expired = `${b.name(TTL_ATTRIBUTE)} < ${b.value(nowEpochSeconds)}`;
  const live = `(NOT (${expired}) AND (${compileCondition(cond, b)}))`;
  return holdsOnAbsentItem(cond) ? `${live} OR (${expired})` : live;
}

/** `SET … REMOVE …` for an `UpdateSpec`; a no-op `REMOVE` when both lists are empty. */
export function compileUpdate(
  set: Readonly<Record<string, unknown>> | undefined,
  remove: readonly string[] | undefined,
  b: ExpressionBuilder,
  add?: Readonly<Record<string, number>>,
): string {
  const assignments = Object.entries(set ?? {}).map(
    ([attribute, value]) => `${b.name(attribute)} = ${b.value(value)}`,
  );
  const removals = (remove ?? []).map((attribute) => b.name(attribute));
  const additions = Object.entries(add ?? {}).map(
    ([attribute, value]) => `${b.name(attribute)} ${b.value(value)}`,
  );
  if (assignments.length === 0 && removals.length === 0 && additions.length === 0) {
    // The memory adapter accepts an empty update (it upserts the key and checks the
    // condition); DynamoDB rejects an empty expression. Removing an attribute that
    // is never written has the same effect.
    return `REMOVE ${b.name(NOOP_ATTRIBUTE)}`;
  }
  return [
    assignments.length > 0 ? `SET ${assignments.join(', ')}` : '',
    removals.length > 0 ? `REMOVE ${removals.join(', ')}` : '',
    additions.length > 0 ? `ADD ${additions.join(', ')}` : '',
  ]
    .filter((part) => part !== '')
    .join(' ');
}

/** True when the item's TTL has passed; an expired item counts as absent. */
export function isExpired(item: Readonly<Record<string, unknown>>, nowMs: number): boolean {
  const ttl = item[TTL_ATTRIBUTE];
  return typeof ttl === 'number' && ttl * 1000 < nowMs;
}
