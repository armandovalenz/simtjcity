export const SNAPSHOT_LISTS = ['runs', 'versions', 'comparisons', 'reports', 'proposals', 'members'] as const;
export type SnapshotList = (typeof SNAPSHOT_LISTS)[number];
export type ResourceSnapshot = Readonly<Record<SnapshotList, readonly string[]>>;
export interface SnapshotDiff {
  readonly list: SnapshotList;
  readonly added: string[];
  readonly removed: string[];
}

/** Order-independent set difference per list; empty when nothing changed. */
export function diffSnapshots(before: ResourceSnapshot, after: ResourceSnapshot): SnapshotDiff[] {
  const out: SnapshotDiff[] = [];
  for (const list of SNAPSHOT_LISTS) {
    const b = new Set(before[list]);
    const a = new Set(after[list]);
    const added = [...a].filter((x) => !b.has(x)).sort();
    const removed = [...b].filter((x) => !a.has(x)).sort();
    if (added.length > 0 || removed.length > 0) out.push({ list, added, removed });
  }
  return out;
}

/** 7.2 leak check: true when any non-empty `values` entry occurs in the serialized body. */
export function containsAnyValue(body: unknown, values: readonly string[]): boolean {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return values.some((v) => v !== '' && text.includes(v));
}
