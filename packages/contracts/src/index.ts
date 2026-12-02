// Public barrel of @simtj/contracts. Contract families are exported here as they
// are added. Tools (src/tools) and arbitraries (src/testing) are never exported
// from this entry point; arbitraries live under the "./testing" subpath.

export const PACKAGE_NAME = '@simtj/contracts' as const;

export { canonicalJson, sha256Hex } from './canonical-json.js';

export * from './constants/bounds.js';
export * from './constants/signals.js';
export * from './constants/labels.js';
export * from './constants/metrics.js';
export * from './constants/comparison.js';
export * from './constants/service-region.js';
export * from './constants/transit-catalog.js';
export * from './demand/vehicle-class.js';

export * from './errors/codes.js';
export * from './errors/envelope.js';
export * from './errors/adapter.js';

export * from './access/roles.js';
export * from './access/permissions.js';
export * from './access/authorize.js';
export * from './access/membership.js';
export * from './access/allowlist.js';
export * from './access/member-view.js';

export * from './project/project.js';
export * from './project/project-deletion.js';
export * from './project/study-area.js';
export * from './network/network-revision.js';
export * from './network/reference-checker.js';
export * from './network/conversion-settings.js';
export * from './network/id-mapping.js';
export * from './network/feature-index.js';
export * from './network/sidewalks.js';
export * from './network/transit-stop-catalog.js';
export * from './network/network-geometry.js';
export * from './demand/zones.js';
export * from './demand/demand-inputs.js';
export * from './demand/demand-builds.js';
export * from './demand/demand-pointer.js';
export * from './demand/default-demand.js';
export * from './constants/default-demand.js';
export * from './demand/zone-set-pointer.js';
export * from './api/page.js';
export * from './api/scenario-zone-views.js';
export * from './api/requests.js';
export * from './api/views.js';

export * from './scenario/operations.js';
export * from './scenario/operation-target.js';
export * from './scenario/patch-set.js';
export * from './scenario/scenario-version.js';

export * from './run/lifecycle.js';
export * from './run/run.js';
export * from './run/run-routability.js';
export * from './run/run-documents.js';
export * from './run/edge-metrics.js';
export * from './run/signal-state-chunk.js';
export * from './constants/run.js';
export * from './run/run-event.js';
export * from './run/trajectory.js';
export * from './run/fingerprint.js';

export * from './comparison/comparison-result.js';
export * from './comparison/comparison-requests.js';

export * from './storage/keys.js';

export * from './constants/planning.js';
export * from './constants/ai-requests.js';
export * from './constants/helper-chat.js';
export * from './ai/planning.js';
export * from './ai/evaluation-report.js';
export * from './ai/evaluation-report-list.js';
export * from './ai/ai-requests.js';
export * from './ai/helper-chat.js';
export * from './ai/recommendation-target.js';
export * from './ai/recommendation.js';
export * from './ai/proposal-decision.js';

export * from './registry.js';
export { parseContract, type ContractOf, type ParseResult } from './validate.js';

export * from './primitives/bounded.js';
export * from './primitives/checksum.js';
export * from './primitives/email.js';
export * from './primitives/geo.js';
export * from './primitives/ids.js';
export * from './primitives/refinement.js';
export * from './primitives/schema-version.js';
export {
  UTC_TIMESTAMP_PATTERN,
  UtcTimestampSchema,
  utcTimestampToEpochMillis,
  type UtcTimestamp,
} from './primitives/time.js';
