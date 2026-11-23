export interface Outcome {
  readonly projectId: string;
  readonly kind: 'deleted' | 'swept' | 'stranded' | 'not-owned';
  readonly code?: string;
  readonly lastStatus?: string | null;
}
export interface CleanupSummary {
  readonly projects: readonly { projectId: string; outcome: string }[];
  readonly deleted: number;
  readonly swept: number;
  readonly stranded: readonly { projectId: string; code: string; lastStatus: string | null }[];
}

export function summarizeCleanup(
  ledger: readonly string[],
  resweep: readonly string[],
  outcomes: readonly Outcome[],
): CleanupSummary {
  const ids = [...new Set([...ledger, ...resweep])].sort();
  const last = new Map<string, Outcome>();
  for (const o of outcomes) last.set(o.projectId, o);
  const projects = ids.map((projectId) => ({ projectId, outcome: last.get(projectId)?.kind ?? 'not-attempted' }));
  const stranded: { projectId: string; code: string; lastStatus: string | null }[] = [];
  for (const id of ids) {
    const o = last.get(id);
    if (o === undefined) stranded.push({ projectId: id, code: 'E2E_CLEANUP_NOT_ATTEMPTED', lastStatus: null });
    else if (o.kind === 'not-owned') stranded.push({ projectId: id, code: 'E2E_SWEEP_NOT_OWNED', lastStatus: o.lastStatus ?? null });
    else if (o.kind === 'stranded') stranded.push({ projectId: id, code: o.code ?? 'UNKNOWN', lastStatus: o.lastStatus ?? null });
  }
  return {
    projects,
    deleted: ids.filter((i) => last.get(i)?.kind === 'deleted').length,
    swept: ids.filter((i) => last.get(i)?.kind === 'swept').length,
    stranded,
  };
}
