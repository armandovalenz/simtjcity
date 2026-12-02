// Helper_Proposal_Persister (Requirement 17 criteria 9 to 14, 52, 58 to 62; design
// "Helper_API: persist step"). Turns the product agent's `proposeScenarioEdit` draft into a
// stored, validated Helper proposal, or into a fixed refusal message. The product agent
// never writes: this is the only place a Helper proposal is stored, and a stored proposal
// is not a scenario version (only `approveCandidate` creates one).
//
// Sequence (nothing is written before step 6):
//   1. `proposal.approve` permission            -> PROPOSAL_NOT_ALLOWED
//   2. the request scope and a consistent read of the scenario; the request's version is the
//      head and its network revision is the scenario's -> PROPOSAL_STALE
//   3. deterministic IDs from project, caller, session and idempotency key; an existing
//      pointer is an idempotent replay: return the stored card, write nothing
//   4. merge the draft onto the source version, `checkPatchSetReferences`, the injected
//      Patch_Set_Validator                        -> PROPOSAL_INVALID (feature IDs named)
//   5. read `maxAiRequestsPerUserPerDay`          -> PROPOSAL_UNAVAILABLE (fail closed)
//   6. artifact first (`putImmutable`, never overwritten), then ONE transaction: the pointer
//      put (`attribute_not_exists`) and the `AIRATE#<sub>` / `DAY#<utc>` counter update
//      (cancellation by entry index: pointer exists = replay, counter = PROPOSAL_RATE_LIMITED,
//      anything else = PROPOSAL_UNAVAILABLE). A cancellation deletes the artifact this call
//      wrote, so the counter moves exactly when the pointer exists.
//   7. the `reviewScenarioProposal` card, built from the stored artifact.
import {
  CURRENT_SCHEMA_VERSION,
  aiResultKey,
  canonicalJson,
  checkPatchSetReferences,
  mergeCandidateOperations,
  parseContract,
  projectItemsPartitionValue,
  sha256Hex,
  authorize,
  type FieldError,
  type HelperChatRequest,
  type HelperComputedChange,
  type HelperProposalFailure,
  type HelperProposeScenarioEditAction,
  type HelperReviewScenarioProposalAction,
  type Operation,
  type PlanningProposal,
  type Role,
} from '@simtj/contracts';
import { KeyExists, type Blob } from '../ports/blob.js';
import { TransactionCanceled, type Db } from '../ports/db.js';
import type { Logger } from '../ports/logger.js';
import type { Clock, Params } from '../ports/services.js';
import type { Condition, Item, TransactOp } from '../ports/types.js';
import {
  aiRateCounterKey,
  fromItem,
  proposalPointerKey,
  scenarioKey,
  scenarioVersionKey,
} from '../store/items.js';
import { checksumOf, loadMergeInputs, parseJson } from './approval.js';
import type { RefusalReason } from './helper-proposal-messages.js';
import { reasonsFromIssues } from './helper-refusal-reasons.js';
import type { PatchSetValidator } from './patch-set-validation.js';

const JSON_TYPE = 'application/json';
const CANCELLED_CONDITION = 'ConditionalCheckFailed';
/** Transaction entry order (design step 6). */
const ENTRY_POINTER = 0;
const ENTRY_COUNTER = 1;
/** The counter item lives two days, as the Requirement 9 counter does. */
export const COUNTER_TTL_SECONDS = 2 * 86_400;

export interface HelperProposalDeps {
  readonly db: Db;
  readonly blob: Blob;
  readonly params: Params;
  readonly clock: Clock;
  readonly logger: Logger;
}

export interface HelperProposalInput {
  readonly projectId: string;
  readonly sub: string;
  readonly role: Role;
  readonly request: HelperChatRequest;
  readonly draft: HelperProposeScenarioEditAction;
  readonly correlationId: string;
  readonly requestId: string;
  readonly validator: PatchSetValidator;
}

export type HelperProposalOutcome =
  | {
      readonly kind: 'STORED';
      readonly card: HelperReviewScenarioProposalAction;
      /** True when the pointer already existed: nothing was written and nothing was counted. */
      readonly replay: boolean;
    }
  | {
      readonly kind: 'REFUSED';
      readonly failure: HelperProposalFailure;
      /** Feature IDs of a `PROPOSAL_INVALID` refusal, for the fixed message. */
      readonly featureIds: readonly string[];
      /** Structured reasons of a `PROPOSAL_INVALID` refusal; empty when none is known. */
      readonly reasons: readonly RefusalReason[];
    };

/** Thrown inside the persister to stop with a refusal. Never leaves this module. */
class Refusal extends Error {
  override readonly name = 'Refusal';
  constructor(
    readonly failure: HelperProposalFailure,
    readonly featureIds: readonly string[] = [],
    readonly reasons: readonly RefusalReason[] = [],
  ) {
    super(failure);
  }
}

/** The `prop-`, candidate and `req-` IDs of one turn (17.12): a hash, so a retry derives the same. */
export function deriveHelperProposalIds(args: {
  readonly projectId: string;
  readonly sub: string;
  readonly sessionId: string;
  readonly idempotencyKey: string;
}): { readonly proposalId: string; readonly candidateId: string; readonly requestId: string } {
  const digest = sha256Hex(
    [args.projectId, args.sub, args.sessionId, args.idempotencyKey].join('\n'),
  );
  return {
    proposalId: `prop-${digest.slice(0, 40)}`,
    candidateId: `cand-${digest.slice(40, 64)}`,
    requestId: `req-${digest.slice(0, 40)}`,
  };
}

/** `yyyy-mm-dd` of the UTC day of `now` (17.59). */
export const utcDay = (now: Date): string => now.toISOString().slice(0, 10);

/** The feature IDs an operation names, for the refusal message. */
export function featureIdsOf(operation: Operation): string[] {
  switch (operation.type) {
    case 'SET_EDGE_DIRECTION':
    case 'REVERSE_DIRECTION':
      return [operation.edgeId];
    case 'SET_SIGNAL_PHASE':
    case 'ADD_TRAFFIC_SIGNAL':
    case 'REMOVE_TRAFFIC_SIGNAL':
      return [operation.junctionId];
    case 'UPSERT_TRANSIT_ROUTE':
      return [operation.routeId, ...operation.stopIds];
    case 'REMOVE_TRANSIT_ROUTE':
      return [operation.routeId];
  }
}

/**
 * Persists a Helper draft. Never throws: an unexpected failure is `PROPOSAL_UNAVAILABLE`
 * and is logged by category only (no draft text, no message text, no AWS detail).
 */
export async function persistHelperProposal(
  deps: HelperProposalDeps,
  input: HelperProposalInput,
): Promise<HelperProposalOutcome> {
  try {
    return await persist(deps, input);
  } catch (error) {
    if (error instanceof Refusal) {
      return {
        kind: 'REFUSED',
        failure: error.failure,
        featureIds: error.featureIds,
        reasons: error.reasons,
      };
    }
    return { kind: 'REFUSED', failure: 'PROPOSAL_UNAVAILABLE', featureIds: [], reasons: [] };
  }
}

async function persist(
  deps: HelperProposalDeps,
  input: HelperProposalInput,
): Promise<HelperProposalOutcome> {
  const { db, blob } = deps;
  const { projectId, request, draft } = input;
  // 1. Permission (17.9). Project membership was decided by the pipeline.
  const allowed = authorize({
    role: input.role,
    permission: 'proposal.approve',
    isProjectMember: true,
    isRunCreator: false,
  });
  if (!allowed.allowed) throw new Refusal('PROPOSAL_NOT_ALLOWED');
  // 2. Scope and head (17.9). The IDs come from the validated request, never from the draft.
  const { scenarioId, scenarioVersionId, networkRevisionId } = request;
  if (scenarioId === undefined || scenarioVersionId === undefined) {
    throw new Refusal('PROPOSAL_STALE');
  }
  const scenarioItem = await db.get(scenarioKey(projectId, scenarioId), { consistent: true });
  if (scenarioItem === null) throw new Refusal('PROPOSAL_STALE');
  const scenario = fromItem('Scenario', scenarioItem);
  if (
    scenario.headVersionId !== scenarioVersionId ||
    networkRevisionId !== scenario.networkRevisionId ||
    (request.areaId !== undefined && request.areaId !== scenario.areaId)
  ) {
    throw new Refusal('PROPOSAL_STALE');
  }
  // 3. Deterministic IDs and the idempotent replay (17.12).
  const ids = deriveHelperProposalIds({
    projectId,
    sub: input.sub,
    sessionId: request.sessionId,
    idempotencyKey: request.idempotencyKey,
  });
  const existing = await db.get(proposalPointerKey(ids.proposalId), { consistent: true });
  if (existing !== null) {
    return { kind: 'STORED', card: await cardFromPointer(blob, existing, projectId), replay: true };
  }
  // 4. The proposal, then the merged patch set through the same checks as approval (17.9).
  const draftOpIds = new Set(draft.operations.map((operation) => operation.opId));
  const computedChange = draft.computedChange;
  if (computedChange?.some((change) => !draftOpIds.has(change.opId)) === true) {
    throw new Refusal('PROPOSAL_INVALID');
  }
  const proposal = buildProposal(deps.clock, input, scenario.networkRevisionId, ids);
  const parsedProposal = parseContract('PlanningProposal', proposal);
  if (!parsedProposal.ok) {
    throw new Refusal(
      'PROPOSAL_INVALID',
      idsOfFieldErrors(parsedProposal.issues.fieldErrors, draft.operations, '/candidates/0'),
    );
  }
  await checkMerged(deps, input, scenario, scenarioId, scenarioVersionId);
  // 5. The daily limit, read per request, fail closed (17.61).
  const limit = await readDailyLimit(deps.params);
  // 6. Artifact first, then pointer and counter in one transaction (17.10, 17.59).
  const key = aiResultKey({ projectId, requestId: ids.requestId });
  const bytes = Buffer.from(canonicalJson(parsedProposal.value), 'utf8');
  let stored = { proposal: parsedProposal.value, checksum: checksumOf(bytes) };
  let wroteArtifact = true;
  try {
    await blob.putImmutable(key, bytes, JSON_TYPE);
  } catch (error) {
    if (!(error instanceof KeyExists)) throw new Refusal('PROPOSAL_UNAVAILABLE');
    // An artifact left by an earlier attempt of this same turn: reuse it, never overwrite it.
    // This call did not write it, so this call never deletes it.
    stored = await loadStoredArtifact(blob, key, projectId, ids.proposalId);
    wroteArtifact = false;
  }
  const outcome = await commit(deps, input, {
    key,
    checksum: stored.checksum,
    scenarioId,
    ids,
    limit,
    ...(computedChange === undefined ? {} : { computedChange }),
  });
  if (outcome === 'REPLAY') {
    // The pointer exists, so the artifact it names is live: never delete it.
    const pointer = await db.get(proposalPointerKey(ids.proposalId), { consistent: true });
    if (pointer === null) throw new Refusal('PROPOSAL_UNAVAILABLE');
    return { kind: 'STORED', card: await cardFromPointer(blob, pointer, projectId), replay: true };
  }
  if (outcome !== 'COMMITTED') {
    if (wroteArtifact) await cleanUp(deps, input, key, ids.proposalId);
    throw new Refusal(outcome);
  }
  // 7. The card, from the stored artifact.
  return {
    kind: 'STORED',
    card: cardFrom(stored.proposal, scenarioId, computedChange),
    replay: false,
  };
}

function buildProposal(
  clock: Clock,
  input: HelperProposalInput,
  networkRevisionId: string,
  ids: { readonly proposalId: string; readonly candidateId: string },
): unknown {
  const { draft, request } = input;
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.PlanningProposal,
    proposalId: ids.proposalId,
    projectId: input.projectId,
    sourceScenarioVersionId: request.scenarioVersionId,
    baseNetworkRevisionId: networkRevisionId,
    candidates: [
      {
        candidateId: ids.candidateId,
        operations: draft.operations,
        rationale: draft.rationale,
        assumptions: draft.assumptions,
        validated: true,
        ...(draft.risks === undefined ? {} : { risks: draft.risks }),
        ...(draft.expectedDirection === undefined
          ? {}
          : { expectedDirection: draft.expectedDirection }),
      },
    ],
    requiresUserApproval: true,
    origin: 'HELPER_CHAT',
    locale: request.locale,
    correlationId: input.correlationId,
    createdAt: clock.now().toISOString(),
  };
}

/** The checks of `approveCandidate` on the merged patch set (17.9). */
async function checkMerged(
  deps: HelperProposalDeps,
  input: HelperProposalInput,
  scenario: ReturnType<typeof fromItem<'Scenario'>>,
  scenarioId: string,
  scenarioVersionId: string,
): Promise<void> {
  const { db, blob } = deps;
  const draftOps = input.draft.operations;
  const sourceItem = await db.get(scenarioVersionKey(scenarioId, scenarioVersionId), {
    consistent: true,
  });
  if (sourceItem === null) throw new Refusal('PROPOSAL_STALE');
  const source = fromItem('ScenarioVersion', sourceItem);
  const sourceObject = await blob.get(source.interventionsS3Key);
  if (sourceObject === null || checksumOf(sourceObject.bytes) !== source.interventionsChecksum) {
    deps.logger.log('error', 'stored_contract.invalid', {
      requestId: input.requestId,
      correlationId: input.correlationId,
      projectId: input.projectId,
      errorCode: 'SOURCE_CHECKSUM_MISMATCH',
    });
    throw new Refusal('PROPOSAL_UNAVAILABLE');
  }
  const sourcePatchSet = parseContract('PatchSet', parseJson(sourceObject.bytes));
  if (!sourcePatchSet.ok) throw new Refusal('PROPOSAL_UNAVAILABLE');
  const mergedOperations = mergeCandidateOperations(sourcePatchSet.value.operations, draftOps);
  const merged = parseContract('PatchSet', {
    schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
    baseNetworkRevisionId: scenario.networkRevisionId,
    operations: mergedOperations,
  });
  if (!merged.ok) {
    throw new Refusal(
      'PROPOSAL_INVALID',
      idsOfFieldErrors(merged.issues.fieldErrors, mergedOperations, ''),
    );
  }
  const { index, roads } = await loadMergeInputs(blob, scenario);
  const references = checkPatchSetReferences(merged.value, index);
  if (references.length > 0) {
    const unresolved = references.flatMap((error) =>
      error.code === 'UNKNOWN_REFERENCE' ? [error.unresolvedId] : [],
    );
    const reasons: RefusalReason[] = references.map((error) =>
      error.code === 'UNKNOWN_REFERENCE'
        ? {
            code: 'UNKNOWN_REFERENCE',
            ...(error.path.endsWith('/phaseId') ? { detail: 'PHASE' as const } : {}),
            ids: [error.unresolvedId],
          }
        : { code: error.code, ids: [] },
    );
    throw new Refusal('PROPOSAL_INVALID', [...new Set(unresolved)], reasons);
  }
  const errors = input
    .validator(merged.value, index, roads)
    .filter((issue) => issue.severity === 'ERROR');
  if (errors.length > 0) {
    const byOpId = new Map(merged.value.operations.map((operation) => [operation.opId, operation]));
    const named = errors.flatMap((issue) => {
      const operation = issue.opId === undefined ? undefined : byOpId.get(issue.opId);
      return [...issue.affectedIds, ...(operation === undefined ? [] : featureIdsOf(operation))];
    });
    throw new Refusal(
      'PROPOSAL_INVALID',
      [...new Set(named)],
      reasonsFromIssues(errors, merged.value, index, roads),
    );
  }
}

/** Feature IDs of the operations a schema issue points at (`<prefix>/operations/<n>/…`). */
function idsOfFieldErrors(
  fieldErrors: readonly FieldError[],
  operations: readonly Operation[],
  prefix: string,
): string[] {
  const pattern = new RegExp(`^${prefix}/operations/(\\d+)`);
  return fieldErrors.flatMap((error) => {
    const at = pattern.exec(error.path)?.[1];
    const operation = at === undefined ? undefined : operations[Number(at)];
    return operation === undefined ? [] : featureIdsOf(operation);
  });
}

async function readDailyLimit(params: Params): Promise<number> {
  let value: number;
  try {
    value = await params.getNumber('maxAiRequestsPerUserPerDay');
  } catch {
    throw new Refusal('PROPOSAL_UNAVAILABLE');
  }
  if (!Number.isInteger(value) || value < 1) throw new Refusal('PROPOSAL_UNAVAILABLE');
  return value;
}

type CommitOutcome = 'COMMITTED' | 'REPLAY' | HelperProposalFailure;

/**
 * The one transaction of step 6. Returns `REPLAY` when the pointer already exists, and a
 * refusal code for a counter or other cancellation. An error that is not a cancellation
 * (a timeout, for instance) may have committed: the pointer is read back before anything
 * is called a failure.
 */
async function commit(
  deps: HelperProposalDeps,
  input: HelperProposalInput,
  args: {
    readonly key: string;
    readonly checksum: string;
    readonly scenarioId: string;
    readonly ids: {
      readonly proposalId: string;
      readonly candidateId: string;
      readonly requestId: string;
    };
    readonly limit: number;
    readonly computedChange?: readonly HelperComputedChange[];
  },
): Promise<CommitOutcome> {
  const now = deps.clock.now();
  const pointer: Item = {
    ...proposalPointerKey(args.ids.proposalId),
    ProjectItemsPK: projectItemsPartitionValue({ projectId: input.projectId }),
    proposalId: args.ids.proposalId,
    projectId: input.projectId,
    scenarioId: args.scenarioId,
    requestId: args.ids.requestId,
    resultS3Key: args.key,
    resultChecksum: args.checksum,
    origin: 'HELPER_CHAT',
    candidateId: args.ids.candidateId,
    ...(args.computedChange === undefined ? {} : { computedChange: args.computedChange }),
  };
  const belowLimit: Condition = {
    kind: 'or',
    conditions: [
      { kind: 'attributeNotExists', attribute: 'requestCount' },
      { kind: 'lessThan', attribute: 'requestCount', value: args.limit },
    ],
  };
  const ops: TransactOp[] = [
    { kind: 'put', item: pointer, cond: { kind: 'attributeNotExists', attribute: 'PK' } },
    {
      kind: 'update',
      key: aiRateCounterKey(input.sub, utcDay(now)),
      update: {
        set: { expiresAt: Math.floor(now.getTime() / 1000) + COUNTER_TTL_SECONDS },
        add: { requestCount: 1 },
      },
      cond: belowLimit,
    },
  ];
  try {
    await deps.db.transact(ops);
    return 'COMMITTED';
  } catch (error) {
    if (error instanceof TransactionCanceled) {
      const { reasons } = error;
      if (reasons[ENTRY_POINTER] === CANCELLED_CONDITION) return 'REPLAY';
      if (reasons[ENTRY_COUNTER] === CANCELLED_CONDITION) return 'PROPOSAL_RATE_LIMITED';
      return 'PROPOSAL_UNAVAILABLE';
    }
    // Unknown outcome: committed only if the pointer is there.
    try {
      const found = await deps.db.get(proposalPointerKey(args.ids.proposalId), {
        consistent: true,
      });
      if (found !== null) return 'COMMITTED';
    } catch {
      // The read failed too: keep the artifact (a pointer may exist) and let the sweeper decide.
      throw new Refusal('PROPOSAL_UNAVAILABLE');
    }
    return 'PROPOSAL_UNAVAILABLE';
  }
}

/** Deletes the artifact this call wrote (17.52, 17.60). A failure is logged, never thrown. */
async function cleanUp(
  deps: HelperProposalDeps,
  input: HelperProposalInput,
  key: string,
  proposalId: string,
): Promise<void> {
  try {
    await deps.blob.delete(key);
  } catch {
    deps.logger.log('warn', 'helper_proposal.refused', {
      requestId: input.requestId,
      correlationId: input.correlationId,
      projectId: input.projectId,
      proposalId,
      step: 'artifact_cleanup',
      failureCategory: 'CLEANUP_FAILED',
    });
  }
}

async function loadStoredArtifact(
  blob: Blob,
  key: string,
  projectId: string,
  proposalId: string,
): Promise<{ proposal: PlanningProposal; checksum: `sha256:${string}` }> {
  const object = await blob.get(key);
  if (object === null) throw new Refusal('PROPOSAL_UNAVAILABLE');
  const parsed = parseContract('PlanningProposal', parseJson(object.bytes));
  if (
    !parsed.ok ||
    parsed.value.origin !== 'HELPER_CHAT' ||
    parsed.value.projectId !== projectId ||
    parsed.value.proposalId !== proposalId
  ) {
    throw new Refusal('PROPOSAL_UNAVAILABLE');
  }
  return { proposal: parsed.value, checksum: checksumOf(object.bytes) };
}

/** The stored card of an existing pointer (replay), after the artifact passes its checksum. */
async function cardFromPointer(
  blob: Blob,
  pointer: Item,
  projectId: string,
): Promise<HelperReviewScenarioProposalAction> {
  const { resultS3Key, resultChecksum, scenarioId, proposalId } = pointer;
  if (
    pointer['projectId'] !== projectId ||
    pointer['origin'] !== 'HELPER_CHAT' ||
    typeof resultS3Key !== 'string' ||
    typeof resultChecksum !== 'string' ||
    typeof scenarioId !== 'string' ||
    typeof proposalId !== 'string'
  ) {
    throw new Refusal('PROPOSAL_UNAVAILABLE');
  }
  const stored = await loadStoredArtifact(blob, resultS3Key, projectId, proposalId);
  if (stored.checksum !== resultChecksum) throw new Refusal('PROPOSAL_UNAVAILABLE');
  const changes = pointer['computedChange'];
  let computedChange: HelperComputedChange[] | undefined;
  if (changes !== undefined) {
    if (!Array.isArray(changes)) throw new Refusal('PROPOSAL_UNAVAILABLE');
    computedChange = (changes as unknown[]).map((change) => {
      const parsed = parseContract('HelperComputedChange', change);
      if (!parsed.ok) throw new Refusal('PROPOSAL_UNAVAILABLE');
      return parsed.value;
    });
  }
  return cardFrom(stored.proposal, scenarioId, computedChange);
}

/** Builds and validates the public card from a stored proposal (17.11, 17.18). */
function cardFrom(
  proposal: PlanningProposal,
  scenarioId: string,
  computedChange: readonly HelperComputedChange[] | undefined,
): HelperReviewScenarioProposalAction {
  const candidate = proposal.candidates[0];
  if (candidate === undefined) throw new Refusal('PROPOSAL_UNAVAILABLE');
  const card = parseContract('HelperReviewScenarioProposalAction', {
    type: 'reviewScenarioProposal',
    proposalId: proposal.proposalId,
    candidateId: candidate.candidateId,
    scenarioId,
    sourceScenarioVersionId: proposal.sourceScenarioVersionId,
    networkRevisionId: proposal.baseNetworkRevisionId,
    operations: candidate.operations,
    rationale: candidate.rationale,
    assumptions: candidate.assumptions,
    ...(candidate.risks === undefined ? {} : { risks: candidate.risks }),
    ...(computedChange === undefined ? {} : { computedChange }),
    requiresUserApproval: true,
    validated: true,
    simulated: false,
  });
  if (!card.ok) throw new Refusal('PROPOSAL_UNAVAILABLE');
  return card.value;
}
