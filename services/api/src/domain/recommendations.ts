// Recommendations (spin-agent-delegation requirements 15, 16, 19 to 24; design
// "Recommendations, memory and scenario creation"). When a delegated planning or evaluation
// request completes with recommendations, the Helper_API reads the result as the caller,
// checks every place it names against the network data, stores a durable `Recommendation`
// record and then asks the agent to keep a short memory entry that points at it. The record
// is the authority; losing the memory entry loses nothing.
//
// Capture sequence (nothing is written before step 6):
//   1. a source request that already has a record answers with that record (idempotent); a
//      source whose record the user deleted is not captured again
//   2. the result is read through the gateway, as the caller, and parsed against its view
//      contract; only a SUCCEEDED request has recommendations
//   3. recommendations are cut from the result: an evaluation report's `recommendation` and
//      `recommendationTargets`, or the rationale and targets of each validated planning
//      candidate
//   4. every target is validated against the network revision (shared validator); one
//      mismatch rejects the whole capture and nothing is repaired
//   5. long text is cut at a sentence boundary and flagged `truncated`
//   6. the record and its source marker are stored together
//   7. the memory entry is written best effort and its failure is only logged
import {
  CURRENT_SCHEMA_VERSION,
  MAX_HELPER_MEMORY_TEXT_LENGTH,
  MAX_RECOMMENDATIONS_PER_RECORD,
  MAX_RECOMMENDATION_TEXT_LENGTH,
  parseContract,
  type EvaluationRequestView,
  type PlanningRequestView,
  type Recommendation,
  type RecommendationItem,
  type RecommendationTarget,
  type Role,
} from '@simtj/contracts';
import { DomainError } from '../http/errors.js';
import type { Db } from '../ports/db.js';
import type { HelperAgent, HelperAgentCall } from '../ports/helper-agent.js';
import type { HelperDelegationGateway } from '../ports/helper-delegation.js';
import type { Logger } from '../ports/logger.js';
import type { RecommendationStore } from '../ports/recommendations.js';
import type { Clock, Ids } from '../ports/services.js';
import { fromItem, projectKey, scenarioKey } from '../store/items.js';
import {
  validateRecommendationTargets,
  type NetworkFeatureLookup,
  type TargetRejection,
} from './recommendation-targets.js';

export type RecommendationSource = 'planning' | 'evaluation';

export interface CaptureDeps {
  readonly db: Db;
  readonly clock: Clock;
  readonly ids: Ids;
  readonly logger: Logger;
  readonly store: RecommendationStore;
  readonly gateway: HelperDelegationGateway;
  /** Builds the place lookup for one study area of the project. */
  readonly featureLookup: (projectId: string, areaId: string) => NetworkFeatureLookup;
  /** Writes the memory entry. Absent means no entry is written. */
  readonly memory?: HelperAgent;
}

export interface CaptureInput {
  readonly projectId: string;
  readonly source: RecommendationSource;
  readonly sourceRequestId: string;
  readonly sub: string;
  readonly role: Role;
  readonly accessToken: string;
  readonly correlationId: string;
  readonly requestId: string;
  /** For the agent call that writes the memory entry. */
  readonly memoryCall: HelperAgentCall;
}

export type CaptureOutcome =
  | { readonly kind: 'CREATED'; readonly record: Recommendation }
  | { readonly kind: 'EXISTING'; readonly record: Recommendation };

const SENTENCE_END = /[.!?。](?=\s|$)/gu;

/**
 * Cuts `text` to at most `max` characters at a sentence boundary. When the text fits it is
 * returned as is. When it does not, the longest run of whole sentences that fits is kept; a
 * first sentence longer than `max` is cut at the last space, or hard cut as a last resort,
 * never inside a surrogate pair. The result is never longer than `max` and never empty for a
 * non-empty input.
 */
export function truncateAtSentence(
  text: string,
  max: number,
): { readonly text: string; readonly truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  const head = text.slice(0, max);
  let end = -1;
  for (const match of head.matchAll(SENTENCE_END)) end = match.index + match[0].length;
  if (end > 0) return { text: head.slice(0, end).trimEnd(), truncated: true };
  const space = head.lastIndexOf(' ');
  let cut = space > 0 ? head.slice(0, space) : head;
  if (
    cut.length > 0 &&
    cut.charCodeAt(cut.length - 1) >= 0xd800 &&
    cut.charCodeAt(cut.length - 1) <= 0xdbff
  ) {
    cut = cut.slice(0, -1);
  }
  return { text: cut.trimEnd(), truncated: true };
}

/** Source results, reduced to what a record needs. */
interface SourceResult {
  readonly scenarioId: string;
  readonly scenarioVersionId: string;
  readonly runIds: readonly string[];
  readonly networkRevisionId: string;
  readonly items: readonly SourceItem[];
}
interface SourceItem {
  readonly text: string;
  readonly targets: readonly RecommendationTarget[];
  readonly candidateId?: string;
}

const rejectionCode = (
  reason: TargetRejection,
): 'NETWORK_REVISION_MISMATCH' | 'UNKNOWN_REFERENCE' =>
  reason === 'REVISION_MISMATCH' ? 'NETWORK_REVISION_MISMATCH' : 'UNKNOWN_REFERENCE';

function planningSource(view: PlanningRequestView): SourceResult | null {
  const proposal = view.proposal;
  if (view.status !== 'SUCCEEDED' || proposal === undefined) return null;
  const items = proposal.candidates
    .filter((candidate) => candidate.validated && candidate.rationale.length > 0)
    .map((candidate): SourceItem => ({
      text: candidate.rationale,
      targets: candidate.targets ?? [],
      candidateId: candidate.candidateId,
    }));
  return {
    scenarioId: view.scenarioId,
    scenarioVersionId: view.sourceScenarioVersionId,
    runIds: [],
    networkRevisionId: proposal.baseNetworkRevisionId,
    items,
  };
}

async function evaluationSource(
  gateway: HelperDelegationGateway,
  projectId: string,
  view: EvaluationRequestView,
): Promise<SourceResult | null> {
  const report = view.report;
  if (view.status !== 'SUCCEEDED' || report === undefined) return null;
  if (report.recommendation === undefined || report.recommendation.length === 0) return null;
  const runIds = [report.baselineRunId, ...report.comparisonRunIds];
  const runs = await gateway.getRuns(projectId, runIds);
  // The recommendation is about the scenario the compared runs executed: the first
  // comparison run decides, and every run must still exist in the project.
  const subject = runs.find((run) => run.runId === report.comparisonRunIds[0]);
  if (subject === undefined || runs.length !== runIds.length) {
    throw new DomainError('NOT_FOUND');
  }
  return {
    scenarioId: subject.scenarioId,
    scenarioVersionId: subject.scenarioVersionId,
    runIds,
    networkRevisionId: subject.networkRevisionId,
    items: [{ text: report.recommendation, targets: report.recommendationTargets ?? [] }],
  };
}

/** The stored form of one item: text cut at a sentence boundary, targets still named. */
function toRecord(item: SourceItem): RecommendationItem {
  const cut = truncateAtSentence(item.text, MAX_RECOMMENDATION_TEXT_LENGTH);
  // A target the cut text no longer names would contradict the visible sentence.
  const targets = item.targets.filter(
    (target) => target.displayName === undefined || cut.text.includes(target.displayName),
  );
  return {
    text: cut.text,
    ...(targets.length === 0 ? {} : { targets }),
    ...(cut.truncated ? { truncated: true } : {}),
    ...(item.candidateId === undefined ? {} : { candidateId: item.candidateId }),
  };
}

/** The memory entry: a pointer to the record and the first recommendation as a summary. */
export function memoryEntryText(record: Recommendation): string {
  const head = `Recommendation ${record.recommendationId} from ${record.sourceAgent} request ${record.sourceRequestId}, scenario ${record.scenarioId} version ${record.scenarioVersionId}: `;
  const first = record.recommendations[0]?.text ?? '';
  return (
    head + truncateAtSentence(first, Math.max(1, MAX_HELPER_MEMORY_TEXT_LENGTH - head.length)).text
  );
}

async function areaOf(db: Db, projectId: string, scenarioId: string): Promise<string> {
  const item = await db.get(scenarioKey(projectId, scenarioId), { consistent: true });
  if (item === null) throw new DomainError('NOT_FOUND');
  return fromItem('Scenario', item).areaId;
}

/**
 * Stores the recommendations of one completed delegated request. Throws `DomainError`:
 * `NOT_FOUND` when there is nothing to store (unknown, unfinished or deleted), 400
 * `UNKNOWN_REFERENCE` or 409 `NETWORK_REVISION_MISMATCH` when a target does not resolve.
 */
export async function captureRecommendation(
  deps: CaptureDeps,
  input: CaptureInput,
): Promise<CaptureOutcome> {
  const fields = {
    requestId: input.requestId,
    correlationId: input.correlationId,
    projectId: input.projectId,
    delegationTarget: input.source,
    sourceRequestId: input.sourceRequestId,
  } as const;
  // 1. Idempotent: the marker outlives a deleted record.
  const marked = await deps.store.findBySource(input.projectId, input.sourceRequestId);
  if (marked !== null) {
    const record = await deps.store.get(input.projectId, marked);
    if (record === null) throw new DomainError('NOT_FOUND');
    return { kind: 'EXISTING', record };
  }
  // 2. The result, as the caller.
  const raw = await deps.gateway.readRequestView(
    input.projectId,
    input.source,
    input.sourceRequestId,
    {
      sub: input.sub,
      role: input.role,
      accessToken: input.accessToken,
      correlationId: input.correlationId,
    },
  );
  if (raw === null) throw new DomainError('NOT_FOUND');
  const source =
    input.source === 'planning'
      ? planningSource(parseView('PlanningRequestView', raw))
      : await evaluationSource(
          deps.gateway,
          input.projectId,
          parseView('EvaluationRequestView', raw),
        );
  // 3. Nothing to keep: a request without recommendations leaves no record.
  const candidates = source?.items.slice(0, MAX_RECOMMENDATIONS_PER_RECORD) ?? [];
  if (source === null || candidates.length === 0) throw new DomainError('NOT_FOUND');
  // 4. Places.
  const lookup = deps.featureLookup(
    input.projectId,
    await areaOf(deps.db, input.projectId, source.scenarioId),
  );
  for (const item of candidates) {
    const checked = await validateRecommendationTargets({
      targets: item.targets,
      text: item.text,
      networkRevisionId: source.networkRevisionId,
      lookup,
    });
    if (!checked.ok) {
      deps.logger.log('warn', 'recommendation.failed', {
        ...fields,
        failureCategory: 'UNRESOLVED_TARGET',
        errorCode: checked.reason,
      });
      throw new DomainError(rejectionCode(checked.reason));
    }
  }
  // 5 and 6. Cut, build, store.
  const record = buildRecord(deps, input, source, candidates);
  const created = await deps.store.create(record);
  if (created.kind === 'EXISTS') {
    // Lost a race with another capture of the same source: answer with the winner.
    const winner = await deps.store.get(input.projectId, created.recommendationId);
    if (winner === null) throw new DomainError('NOT_FOUND');
    return { kind: 'EXISTING', record: winner };
  }
  deps.logger.log('info', 'recommendation.stored', {
    ...fields,
    recommendationId: record.recommendationId,
  });
  // 7. The memory entry. The durable record is the authority, so this never fails the call.
  await writeMemoryEntry(deps, input, record);
  return { kind: 'CREATED', record };
}

function parseView(name: 'PlanningRequestView', raw: unknown): PlanningRequestView;
function parseView(name: 'EvaluationRequestView', raw: unknown): EvaluationRequestView;
function parseView(
  name: 'PlanningRequestView' | 'EvaluationRequestView',
  raw: unknown,
): PlanningRequestView | EvaluationRequestView {
  const parsed = parseContract(name, raw);
  // A view that breaks its own contract is a server fault, never repaired.
  if (!parsed.ok) throw new DomainError('INTERNAL_ERROR');
  return parsed.value;
}

function buildRecord(
  deps: CaptureDeps,
  input: CaptureInput,
  source: SourceResult,
  items: readonly SourceItem[],
): Recommendation {
  const record: Recommendation = {
    schemaVersion: CURRENT_SCHEMA_VERSION.Recommendation,
    recommendationId: deps.ids.next('rec'),
    projectId: input.projectId,
    sourceAgent: input.source,
    sourceRequestId: input.sourceRequestId,
    scenarioId: source.scenarioId,
    scenarioVersionId: source.scenarioVersionId,
    runIds: [...source.runIds],
    recommendations: items.map(toRecord),
    createdAt: deps.clock.now().toISOString(),
    createdBy: input.sub,
  };
  const parsed = parseContract('Recommendation', record);
  if (!parsed.ok) throw new DomainError('INTERNAL_ERROR');
  return parsed.value;
}

async function writeMemoryEntry(
  deps: CaptureDeps,
  input: CaptureInput,
  record: Recommendation,
): Promise<void> {
  if (deps.memory === undefined) return;
  try {
    await deps.memory.writeMemory(input.memoryCall, {
      kind: 'DELEGATION_RECOMMENDATION',
      text: memoryEntryText(record),
    });
  } catch {
    deps.logger.log('warn', 'recommendation.failed', {
      requestId: input.requestId,
      correlationId: input.correlationId,
      projectId: input.projectId,
      failureCategory: 'MEMORY_WRITE',
      recommendationId: record.recommendationId,
    });
  }
}

// --- list, get, delete -----------------------------------------------------------

/**
 * Who may delete a record: the user in `createdBy`, the project's creator (its owner), and
 * a caller whose role manages members of every project (the Admin). Evaluation of the
 * delete permission is by identity, so the route needs only project membership.
 */
export async function canDeleteRecommendation(
  db: Db,
  args: { readonly projectId: string; readonly sub: string; readonly role: Role },
  record: Recommendation,
): Promise<boolean> {
  if (record.createdBy === args.sub) return true;
  const project = await db.get(projectKey(args.projectId), { consistent: true });
  const owner: unknown = project?.['createdBy'];
  if (owner === args.sub) return true;
  return args.role === 'simtj-admin';
}
