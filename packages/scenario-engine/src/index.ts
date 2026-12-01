// @simtj/scenario-engine: the pure patch set model, apply/undo and validation shared by the 2D
// editor, the Version_Service, the Approval_Endpoint and the planning agent's tools (2d-editor
// design "@simtj/scenario-engine public API"). No DOM, network, file system or AWS access.
export const PACKAGE_NAME = '@simtj/scenario-engine' as const;

export {
  buildNetworkContext,
  withSignalPrograms,
  type Direction,
  type EdgeInfo,
  type JunctionInfo,
  type NetworkContext,
  type NetworkContextError,
  type NetworkContextErrorDetail,
  type NetworkContextResult,
  type TransitRouteDef,
} from './network-context.js';
export {
  applyPatchSet,
  arcsOf,
  baseEffectiveNetwork,
  effectiveNetworkKey,
  type Arc,
  type EffectiveNetwork,
} from './effective-network.js';
export { applyEdit, type EditAction, type EditRejection, type EditResult } from './edits.js';
export { MAX_UNDO_ENTRIES, emptyHistory, record, redo, undo, type EditHistory } from './history.js';
export { normalizePatchSet, serializePatchSet } from './serialize.js';
export {
  signalGroupMates,
  resetSignalJunctionIds,
  groupPhaseEditJunctionIds,
} from './signal-groups.js';
export { newRouteId, type OpIdSource } from './ids.js';
export { ISSUE_CODES, ISSUE_SEVERITY, type IssueCode } from './issue-codes.js';
export { validatePatchSet, type ValidationIssue, type ValidationResult } from './validate/index.js';
export { isGrandfatheredCycle } from './validate/signals.js';
