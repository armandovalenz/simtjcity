// Maps the two store failure modes to envelopes so no exception message, stack or key
// reaches a body (Requirement 12.1). Everything else propagates to the handler.
import { toErrorEnvelope } from '../http/envelope.js';
import type { ComparisonFailureCategory } from './log.js';
import type { ServiceOutcome } from './outcome.js';
import { StoreUnavailableError } from './ports.js';
import { StoredContractError } from './stored.js';

function categoryOf(contract: string): ComparisonFailureCategory {
  switch (contract) {
    case 'Run':
    case 'ScenarioVersion':
      return 'RUN_ARTIFACT_INVALID';
    case 'DemandPointer':
      return 'DEMAND_ARTIFACT_INVALID';
    default:
      return 'COMPARISON_ARTIFACT_INVALID';
  }
}

/** Maps a thrown value to an outcome, or `null` when it is not a modelled failure. */
export function errorOutcome(
  error: unknown,
  correlationId: string,
): (ServiceOutcome<never> & { envelope: unknown }) | null {
  if (
    error instanceof StoreUnavailableError ||
    (error instanceof Error && error.name === 'TimeoutError')
  ) {
    return {
      status: 503,
      envelope: toErrorEnvelope('SERVICE_UNAVAILABLE', undefined, correlationId),
      log: { failureCategory: 'STORE_UNAVAILABLE' },
    };
  }
  if (error instanceof StoredContractError) {
    return {
      status: 500,
      envelope: toErrorEnvelope('INTERNAL_ERROR', undefined, correlationId),
      log: { failureCategory: categoryOf(error.contract), failedCheck: `ITEM_${error.contract}` },
    };
  }
  return null;
}

export async function guarded<B>(
  correlationId: string,
  fn: () => Promise<ServiceOutcome<B>>,
): Promise<ServiceOutcome<B>> {
  try {
    return await fn();
  } catch (error) {
    const mapped = errorOutcome(error, correlationId);
    if (mapped === null) throw error;
    return mapped;
  }
}
