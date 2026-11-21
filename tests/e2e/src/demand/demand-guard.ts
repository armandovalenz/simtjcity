export interface ProjectDemand {
  readonly projectId: string;
  readonly areaId: string;
  readonly zoneSetRevisionId: string;
  readonly demandBuildId: string;
  readonly demandRevisionId: string;
  readonly buildSeconds: { value: number; unit: string } | { value: null; reason: string };
}

export interface ProjectDemandRegistry {
  set(d: ProjectDemand): void;
  get(projectId: string): ProjectDemand | null;
  all(): readonly ProjectDemand[];
}

/** In-memory registry: a project's demand is written once. */
export function createProjectDemandRegistry(): ProjectDemandRegistry {
  const m = new Map<string, ProjectDemand>();
  return {
    set(d) {
      if (m.has(d.projectId)) throw new Error(`E2E_DEMAND_ALREADY_REGISTERED: ${d.projectId}`);
      m.set(d.projectId, d);
    },
    get: (id) => m.get(id) ?? null,
    all: () => [...m.values()],
  };
}

export type DemandCarrier =
  | { kind: 'scenario-create' | 'version-save'; requestPath: string }
  | { kind: 'run-item'; runId: string };
export interface DemandGuardViolation {
  readonly code: 'E2E_FOREIGN_DEMAND_REVISION';
  readonly projectId: string;
  readonly demandRevisionId: string | null;
  readonly carrier: DemandCarrier;
}

/** Null when the carried revision is the project's own; a violation otherwise (14.4, 14.6, 3.1). */
export function checkDemandBinding(
  projectId: string,
  demandRevisionId: string | null | undefined,
  carrier: DemandCarrier,
  registry: Pick<ProjectDemandRegistry, 'get'>,
): DemandGuardViolation | null {
  const own = registry.get(projectId)?.demandRevisionId;
  if (own !== undefined && demandRevisionId === own) return null;
  return { code: 'E2E_FOREIGN_DEMAND_REVISION', projectId, demandRevisionId: demandRevisionId ?? null, carrier };
}

export function demandViolationText(v: DemandGuardViolation): string {
  const where = v.carrier.kind === 'run-item' ? v.carrier.runId : v.carrier.requestPath;
  return `${v.code}: ${v.projectId} ${v.demandRevisionId ?? 'null'} ${where}`;
}
