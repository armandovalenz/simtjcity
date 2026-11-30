import type {
  CreateEvaluationDelegation,
  CreatePlanningDelegation,
  CreatedDelegationRequest,
  DelegationReadCaller,
  DelegationRun,
  DelegationScenarioRun,
  HelperDelegationGateway,
} from '../../ports/helper-delegation.js';

/**
 * An in-memory `HelperDelegationGateway` for tests. It is a fake: it creates no real
 * planning or evaluation request. Data is set directly; every request it is asked to
 * create is recorded, and a repeated request id reports `created: false`.
 */
export class FakeHelperDelegationGateway implements HelperDelegationGateway {
  /** Runs by project id. */
  readonly runs = new Map<string, DelegationScenarioRun[]>();
  readonly comparisons = new Map<string, readonly string[]>();
  /** Run-id sets that already have an evaluation report, as sorted comma-joined keys. */
  readonly reports = new Set<string>();
  readonly planningRequests: CreatePlanningDelegation[] = [];
  readonly evaluationRequests: CreateEvaluationDelegation[] = [];
  /** Polling views by `project|target|requestId`, as `setView` stores them. */
  readonly views = new Map<string, unknown>();
  /** The caller of each `readRequestView`, in order. */
  readonly readers: DelegationReadCaller[] = [];
  /** Set to true to behave like a gateway whose request code counts the daily limit. */
  enforcesDailyLimit = false;
  /** When set, every read or create throws, as a failing store would. */
  failure: Error | undefined;

  private check(): void {
    if (this.failure !== undefined) throw this.failure;
  }
  private static key(projectId: string, ids: readonly string[]): string {
    return `${projectId}|${[...ids].sort().join(',')}`;
  }

  addRun(projectId: string, run: DelegationScenarioRun): void {
    this.runs.set(projectId, [...(this.runs.get(projectId) ?? []), run]);
  }
  addComparison(projectId: string, comparisonId: string, runIds: readonly string[]): void {
    this.comparisons.set(`${projectId}|${comparisonId}`, runIds);
  }
  addReport(projectId: string, runIds: readonly string[]): void {
    this.reports.add(FakeHelperDelegationGateway.key(projectId, runIds));
  }

  setView(
    projectId: string,
    target: 'planning' | 'evaluation',
    requestId: string,
    view: unknown,
  ): void {
    this.views.set(`${projectId}|${target}|${requestId}`, view);
  }

  readRequestView(
    projectId: string,
    target: 'planning' | 'evaluation',
    requestId: string,
    caller: DelegationReadCaller,
  ): Promise<unknown> {
    this.check();
    this.readers.push(caller);
    return Promise.resolve(this.views.get(`${projectId}|${target}|${requestId}`) ?? null);
  }

  listScenarioRuns(projectId: string, scenarioId: string): Promise<readonly DelegationRun[]> {
    this.check();
    return Promise.resolve(
      (this.runs.get(projectId) ?? []).filter((r) => r.scenarioId === scenarioId),
    );
  }
  getRuns(projectId: string, runIds: readonly string[]): Promise<readonly DelegationScenarioRun[]> {
    this.check();
    return Promise.resolve(
      (this.runs.get(projectId) ?? []).filter((r) => runIds.includes(r.runId)),
    );
  }
  getComparisonRunIds(projectId: string, comparisonId: string): Promise<readonly string[] | null> {
    this.check();
    return Promise.resolve(this.comparisons.get(`${projectId}|${comparisonId}`) ?? null);
  }
  hasEvaluationReport(projectId: string, runIds: readonly string[]): Promise<boolean> {
    this.check();
    return Promise.resolve(this.reports.has(FakeHelperDelegationGateway.key(projectId, runIds)));
  }
  createPlanningRequest(input: CreatePlanningDelegation): Promise<CreatedDelegationRequest> {
    this.check();
    const created = !this.planningRequests.some((r) => r.requestId === input.requestId);
    if (created) this.planningRequests.push(input);
    return Promise.resolve({ requestId: input.requestId, created });
  }
  createEvaluationRequest(input: CreateEvaluationDelegation): Promise<CreatedDelegationRequest> {
    this.check();
    const created = !this.evaluationRequests.some((r) => r.requestId === input.requestId);
    if (created) this.evaluationRequests.push(input);
    return Promise.resolve({ requestId: input.requestId, created });
  }
}
