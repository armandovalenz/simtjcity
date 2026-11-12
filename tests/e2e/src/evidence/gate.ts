export type TestStatus = 'passed' | 'failed' | 'skipped' | 'flaky' | 'quarantined';
export interface GateInput {
  readonly mode: 'local-fixture' | 'cloud';
  readonly abortCode: string | null;
  readonly sliceTests: ReadonlyMap<string, TestStatus>;
}
export interface GateVerdict {
  readonly verdict: 'MET' | 'NOT_MET';
  readonly reasons: readonly string[];
}

export function computeGateVerdict(i: GateInput): GateVerdict {
  const reasons: string[] = [];
  if (i.abortCode !== null) reasons.push(i.abortCode);
  if (i.mode !== 'cloud') reasons.push('CLOUD_SLICE_NOT_RUN');
  else if (![...i.sliceTests.values()].some((s) => s === 'passed')) reasons.push('CLOUD_SLICE_NOT_RUN');
  for (const [id, s] of [...i.sliceTests].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (s === 'failed') reasons.push(`SLICE_FAILED:${id}`);
    else if (s === 'quarantined') reasons.push(`SLICE_QUARANTINED:${id}`);
    else if (s === 'flaky') reasons.push(`SLICE_FLAKY:${id}`);
    else if (s === 'skipped' && i.mode === 'cloud') reasons.push(`SLICE_FAILED:${id}`);
  }
  const met =
    i.mode === 'cloud' &&
    i.abortCode === null &&
    i.sliceTests.size > 0 &&
    [...i.sliceTests.values()].every((s) => s === 'passed');
  return { verdict: met ? 'MET' : 'NOT_MET', reasons: met ? [] : reasons };
}
