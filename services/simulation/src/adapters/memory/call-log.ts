// A shared, ordered write log. The memory adapters append to it so Properties 1, 6 and 14
// can assert order ("the input PUT comes before the transaction") and counts.
export type CallEntry =
  | { readonly kind: 's3.put'; readonly key: string; readonly stored: boolean }
  | { readonly kind: 's3.delete'; readonly key: string }
  | { readonly kind: 'sfn.start'; readonly name: string; readonly created: boolean }
  | { readonly kind: 'sfn.stop'; readonly executionArn: string }
  | { readonly kind: 'ecs.stop'; readonly taskArn: string }
  | { readonly kind: 'db.transact'; readonly ok: boolean }
  | { readonly kind: 'db.write'; readonly op: 'put' | 'update'; readonly ok: boolean };

export class CallLog {
  readonly entries: CallEntry[] = [];
  record(entry: CallEntry): void {
    this.entries.push(entry);
  }
  ofKind<K extends CallEntry['kind']>(kind: K): Extract<CallEntry, { kind: K }>[] {
    return this.entries.filter((e): e is Extract<CallEntry, { kind: K }> => e.kind === kind);
  }
  /** Index of the first entry of `kind`, or -1. */
  indexOf(kind: CallEntry['kind']): number {
    return this.entries.findIndex((e) => e.kind === kind);
  }
  clear(): void {
    this.entries.length = 0;
  }
}
