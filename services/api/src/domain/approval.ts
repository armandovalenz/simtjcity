// Approval merge (Requirement 23, G1; design "Approval", GP-16, GP-17). Pure domain
// code over the ports. `approveCandidate` is the only caller of `writeVersion` that
// sets `createdBy.kind = AI_APPROVED` (23.10).
//
// The merge itself is `mergeCandidateOperations` from `@simtj/contracts`
// (Requirement 25), shared with the editor and the planning agent, so nothing is
// reimplemented here. The patch set validator is injected: the real
// `@simtj/scenario-engine` adapter fails closed until the 2d-editor spec publishes
// `buildNetworkContext` and `validatePatchSet`.
import {
  CURRENT_SCHEMA_VERSION,
  FIELD_ERROR_ENTRY_CODES,
  FIELD_ERROR_MESSAGES,
  canonicalJson,
  checkPatchSetReferences,
  mergeCandidateOperations,
  networkIdIndexKey,
  networkRoadsKey,
  parseContract,
  parseKey,
  sha256Hex,
  type ApproveCandidateRequest,
  type FieldError,
  type NetworkIdIndex,
  type PatchSet,
  type PlanningProposal,
  type Scenario,
  type ScenarioVersion,
} from '@simtj/contracts';
import { RoadsFeatureCollectionSchema, type RoadsFeatureCollection } from '@simtj/geospatial';
import { DomainError } from '../http/errors.js';
import type { Blob } from '../ports/blob.js';
import { fromItem, proposalPointerKey, scenarioKey, scenarioVersionKey } from '../store/items.js';
import { readDecision, recordAccepted } from './proposal-decisions.js';
import type { PatchSetIssue, PatchSetValidator } from './patch-set-validation.js';
import {
  versionConflict,
  writeVersion,
  type ReservationHooks,
  type VersionDeps,
} from './versions.js';

const MAX_FIELD_MESSAGE = 500;

export { proposalPointerKey };

export interface ApprovalInput extends ReservationHooks {
  readonly projectId: string;
  readonly proposalId: string;
  readonly candidateId: string;
  readonly sub: string;
  readonly request: ApproveCandidateRequest;
  readonly validator: PatchSetValidator;
  /** The request's correlation ID, recorded in the Decision_Record of a Helper proposal (17.53). */
  readonly correlationId: string;
  /** Called, without any value, when the Decision_Record of an accepted Helper proposal is lost (17.34). */
  readonly onDecisionRecordFailed?: () => void;
  /** Called, without any value, when the Source_Version object fails its checksum (23.11). */
  readonly onSourceChecksumMismatch?: () => void;
}

export const checksumOf = (bytes: Uint8Array): `sha256:${string}` => `sha256:${sha256Hex(bytes)}`;

export function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

function proposalInvalid(): DomainError {
  return new DomainError('VALIDATION_ERROR', [
    {
      path: '/proposalId',
      code: 'INVARIANT_VIOLATED',
      message: 'The stored proposal is not valid and cannot be approved.',
    },
  ]);
}

export async function loadMergeInputs(
  blob: Blob,
  scenario: Scenario,
): Promise<{ index: NetworkIdIndex; roads: RoadsFeatureCollection }> {
  const net = {
    projectId: scenario.projectId,
    areaId: scenario.areaId,
    networkRevisionId: scenario.networkRevisionId,
  };
  const rawIndex = await blob.get(networkIdIndexKey(net));
  const rawRoads = await blob.get(networkRoadsKey(net));
  if (rawIndex === null || rawRoads === null) throw new DomainError('INTERNAL_ERROR');
  const index = parseContract('NetworkIdIndex', parseJson(rawIndex.bytes));
  const roads = RoadsFeatureCollectionSchema.safeParse(parseJson(rawRoads.bytes));
  if (!index.ok || !roads.success) throw new DomainError('INTERNAL_ERROR');
  return { index: index.value, roads: roads.data };
}

function issueFieldError(patchSet: PatchSet, issue: PatchSetIssue): FieldError {
  const at = patchSet.operations.findIndex((operation) => operation.opId === issue.opId);
  const known = (FIELD_ERROR_ENTRY_CODES as readonly string[]).includes(issue.code);
  return {
    path: at < 0 ? '/operations' : `/operations/${String(at)}`,
    code: (known ? issue.code : 'INVARIANT_VIOLATED') as FieldError['code'],
    message: issue.message.slice(0, MAX_FIELD_MESSAGE),
  };
}

const referenceMessage = (code: string): string =>
  (FIELD_ERROR_MESSAGES as Readonly<Record<string, string>>)[code] ?? 'This value is not valid.';

/**
 * Steps 2 to 7 of the design (step 1, the request body, is the pipeline's). Any
 * failure before `writeVersion` persists nothing (23.15).
 */
export async function approveCandidate(
  deps: VersionDeps,
  input: ApprovalInput,
): Promise<ScenarioVersion> {
  const { db, blob } = deps;
  const { projectId } = input;

  // 2. Proposal_Pointer. Missing or foreign is the single 404 (23.1, 23.2).
  const pointer = await db.get(proposalPointerKey(input.proposalId), { consistent: true });
  if (pointer === null || pointer['projectId'] !== projectId) throw new DomainError('NOT_FOUND');
  const { scenarioId, resultS3Key, resultChecksum } = pointer;
  if (
    typeof scenarioId !== 'string' ||
    typeof resultS3Key !== 'string' ||
    typeof resultChecksum !== 'string'
  ) {
    throw new DomainError('INTERNAL_ERROR');
  }

  // 3. The proposal artifact: right project, right checksum, valid contract (23.3).
  const parsedKey = parseKey(resultS3Key);
  if (
    parsedKey === null ||
    parsedKey.kind !== 'aiResult' ||
    parsedKey.args['projectId'] !== projectId
  ) {
    throw new DomainError('NOT_FOUND');
  }
  const artifact = await blob.get(resultS3Key);
  if (artifact === null) throw new DomainError('INTERNAL_ERROR');
  if (checksumOf(artifact.bytes) !== resultChecksum) throw proposalInvalid();
  const parsedProposal = parseContract('PlanningProposal', parseJson(artifact.bytes));
  if (!parsedProposal.ok) throw proposalInvalid();
  const proposal: PlanningProposal = parsedProposal.value;
  if (proposal.proposalId !== input.proposalId || proposal.projectId !== projectId) {
    throw proposalInvalid();
  }

  // 4. The candidate; absent gives the same 404 (23.2).
  const candidate = proposal.candidates.find((c) => c.candidateId === input.candidateId);
  if (candidate === undefined) throw new DomainError('NOT_FOUND');
  // 4b. A Helper proposal: a rejected candidate cannot be accepted (17.34).
  const isHelperProposal = proposal.origin === 'HELPER_CHAT';
  if (isHelperProposal) {
    const decided = await readDecision(db, input.proposalId, input.candidateId);
    if (decided?.decision === 'REJECTED') throw new DomainError('PROPOSAL_DECIDED');
  }

  // 5. Scenario and Source_Version, consistent reads (GP-17).
  const scenarioItem = await db.get(scenarioKey(projectId, scenarioId), { consistent: true });
  if (scenarioItem === null) throw new DomainError('NOT_FOUND');
  const scenario = fromItem('Scenario', scenarioItem);
  const sourceItem = await db.get(
    scenarioVersionKey(scenario.scenarioId, proposal.sourceScenarioVersionId),
    { consistent: true },
  );
  if (sourceItem === null) throw new DomainError('NOT_FOUND');
  // A Helper proposal is accepted only on the version it was made for (17.31).
  if (
    isHelperProposal &&
    input.request.expectedHeadVersionId !== proposal.sourceScenarioVersionId
  ) {
    throw versionConflict(scenario.headVersionId);
  }
  const source = fromItem('ScenarioVersion', sourceItem);
  if (source.projectId !== projectId) throw new DomainError('NOT_FOUND');
  // The proposal was made over a network revision this scenario no longer uses.
  if (proposal.baseNetworkRevisionId !== scenario.networkRevisionId) {
    throw new DomainError('NETWORK_REVISION_MISMATCH');
  }

  const sourceObject = await blob.get(source.interventionsS3Key);
  if (sourceObject === null || checksumOf(sourceObject.bytes) !== source.interventionsChecksum) {
    input.onSourceChecksumMismatch?.();
    throw new DomainError('INTERNAL_ERROR');
  }
  const sourcePatchSet = parseContract('PatchSet', parseJson(sourceObject.bytes));
  if (!sourcePatchSet.ok) throw new DomainError('INTERNAL_ERROR');

  // 6. Merged_Patch_Set (23.5): candidate onto the Source_Version, never the head.
  const merged = {
    schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
    baseNetworkRevisionId: scenario.networkRevisionId,
    operations: mergeCandidateOperations(sourcePatchSet.value.operations, candidate.operations),
  };
  const parsedMerged = parseContract('PatchSet', merged);
  if (!parsedMerged.ok) {
    throw new DomainError(parsedMerged.issues.code, parsedMerged.issues.fieldErrors);
  }
  const mergedPatchSet = parsedMerged.value;

  const { index, roads } = await loadMergeInputs(blob, scenario);
  const references = checkPatchSetReferences(mergedPatchSet, index);
  if (references.length > 0) {
    const fieldErrors: FieldError[] = references.map((error) =>
      error.code === 'UNKNOWN_REFERENCE'
        ? {
            path: error.path,
            code: 'UNKNOWN_REFERENCE',
            message: referenceMessage(error.code),
          }
        : {
            path: '/baseNetworkRevisionId',
            code: 'NETWORK_REVISION_MISMATCH',
            message: referenceMessage(error.code),
          },
    );
    throw new DomainError('UNKNOWN_REFERENCE', fieldErrors);
  }
  const errors = input
    .validator(mergedPatchSet, index, roads)
    .filter((issue) => issue.severity === 'ERROR');
  if (errors.length > 0) {
    throw new DomainError(
      'VALIDATION_ERROR',
      errors.map((issue) => issueFieldError(mergedPatchSet, issue)),
    );
  }

  // 7. The single write path. Parent is the Source_Version; `writeVersion` guards the head (23.8).
  const version = await writeVersion(deps, {
    projectId,
    scenario,
    parent: source,
    expectedHeadVersionId: input.request.expectedHeadVersionId,
    demandRevisionId: source.demandRevisionId,
    patchSetBytes: Buffer.from(canonicalJson(mergedPatchSet), 'utf8'),
    operationCount: mergedPatchSet.operations.length,
    createdBy: {
      kind: 'AI_APPROVED',
      userId: input.sub,
      proposalId: input.proposalId,
      candidateId: input.candidateId,
    },
    ...(input.reserved === undefined ? {} : { reserved: input.reserved }),
    ...(input.saveReserved === undefined ? {} : { saveReserved: input.saveReserved }),
  });
  // 8. Best-effort ACCEPTED marker of a Helper proposal. It never fails the approval (17.34).
  if (isHelperProposal) {
    const recorded = await recordAccepted(db, {
      projectId,
      proposalId: input.proposalId,
      candidateId: input.candidateId,
      sub: input.sub,
      decidedAt: deps.clock.now().toISOString(),
      correlationId: input.correlationId,
    });
    if (!recorded) input.onDecisionRecordFailed?.();
  }
  return version;
}
