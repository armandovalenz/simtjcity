// Canonical patch set form (9.7). The target key is the contract's `operationTargetKey`
// (data-contracts 25), never a local copy, so the editor, the approval endpoint and the
// planning agent agree on what two operations conflict over.
import { canonicalJson, operationTargetKey, type PatchSet } from '@simtj/contracts';

type Op = PatchSet['operations'][number];

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Operations ordered by `type`, then Operation_Target_Key (code-unit order), then `opId`. */
export function normalizePatchSet(patchSet: PatchSet): PatchSet {
  const keyed: Array<{ op: Op; key: string }> = patchSet.operations.map((op) => ({
    op,
    key: operationTargetKey(op),
  }));
  keyed.sort(
    (a, b) =>
      compareCodeUnits(a.op.type, b.op.type) ||
      compareCodeUnits(a.key, b.key) ||
      compareCodeUnits(a.op.opId, b.op.opId),
  );
  return { ...patchSet, operations: keyed.map((entry) => entry.op) };
}

/** Identical for patch sets that differ only in operation order. */
export function serializePatchSet(patchSet: PatchSet): string {
  return canonicalJson(normalizePatchSet(patchSet));
}
