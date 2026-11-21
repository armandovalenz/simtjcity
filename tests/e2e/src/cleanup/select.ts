export interface ProjectListing {
  readonly projectId: string;
  readonly name: string;
  readonly createdBy: string;
  readonly createdAt: string;
}
export const DAY_MS = 86_400_000;
export const WEEK_MS = 7 * DAY_MS;

export function isOwnedProject(p: ProjectListing, e2eRunId: string, e2eSubs: ReadonlySet<string>): boolean {
  return p.name.startsWith(`${e2eRunId}-`) && e2eSubs.has(p.createdBy);
}

export function selectSweep(ps: readonly ProjectListing[], nowMs: number, e2eSubs: ReadonlySet<string>): ProjectListing[] {
  return ps.filter(
    (p) => p.name.startsWith('e2e-') && e2eSubs.has(p.createdBy) && nowMs - Date.parse(p.createdAt) > DAY_MS,
  );
}

export interface PriorEvidence {
  readonly e2eRunId: string;
  readonly endedAt: string;
  readonly stranded: readonly { projectId: string; code: string; lastStatus: string | null }[];
}
export interface ResweepCandidate {
  readonly projectId: string;
  readonly sourceE2eRunIds: string[];
}

export function selectStrandedForSweep(
  reports: readonly PriorEvidence[],
  nowMs: number,
  currentRunId?: string,
): ResweepCandidate[] {
  const by = new Map<string, Set<string>>();
  for (const r of reports) {
    const t = Date.parse(r.endedAt);
    if (r.e2eRunId === currentRunId || !(t >= nowMs - WEEK_MS && t <= nowMs)) continue;
    for (const s of r.stranded) {
      const set = by.get(s.projectId) ?? new Set<string>();
      set.add(r.e2eRunId);
      by.set(s.projectId, set);
    }
  }
  return [...by.keys()].sort().map((projectId) => ({
    projectId,
    sourceE2eRunIds: [...(by.get(projectId) ?? [])].sort(),
  }));
}

export type ResweepVerdict = { owned: true } | { owned: false; code: 'E2E_SWEEP_NOT_OWNED' };
export function isResweepOwned(
  record: { requestedBy: string } | null,
  listing: ProjectListing | null,
  e2eSubs: ReadonlySet<string>,
): ResweepVerdict {
  const owner = record !== null ? record.requestedBy : listing?.createdBy;
  return owner !== undefined && e2eSubs.has(owner) ? { owned: true } : { owned: false, code: 'E2E_SWEEP_NOT_OWNED' };
}
