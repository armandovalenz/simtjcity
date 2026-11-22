export interface FindingLike {
  readonly metric: string;
  readonly candidateRunId: string;
  readonly baseline: number;
  readonly candidate: number;
  readonly delta: number;
  readonly evidenceRunIds: readonly string[];
}
export interface DeltaRow {
  readonly metric: string;
  readonly candidateRunId: string;
  readonly baseline: number;
  readonly candidate: number;
  readonly delta: number;
}
export interface FindingsVerdict {
  readonly ok: boolean;
  readonly code: 'E2E_FINDINGS_MISMATCH' | null;
  readonly problems: readonly string[];
}

export function checkFindings(
  findings: readonly FindingLike[],
  deltas: readonly DeltaRow[],
  baselineRunId: string,
  candidateRunIds: readonly string[],
): FindingsVerdict {
  const known = new Set([baselineRunId, ...candidateRunIds]);
  const problems: string[] = [];
  findings.forEach((f, i) => {
    const d = deltas.find((x) => x.metric === f.metric && x.candidateRunId === f.candidateRunId);
    if (d === undefined || d.baseline !== f.baseline || d.candidate !== f.candidate || d.delta !== f.delta) {
      problems.push(`findings[${String(i)}]`);
    }
    f.evidenceRunIds.forEach((r, j) => {
      if (!known.has(r)) problems.push(`findings[${String(i)}].evidenceRunIds[${String(j)}]`);
    });
  });
  return { ok: problems.length === 0, code: problems.length === 0 ? null : 'E2E_FINDINGS_MISMATCH', problems };
}
