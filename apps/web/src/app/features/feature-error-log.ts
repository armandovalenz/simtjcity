// The Feature_Boundary log entry (Requirement 12.4): no message, no stack, no component stack.
import type { LogEntry } from '../../shared/logging/types';
import type { FeatureName } from './retryable-lazy';

export type FeatureFailureCategory = 'CHUNK_LOAD_FAILED' | 'RENDER_ERROR';

/**
 * Browser wording of a failed `import()`: Chrome "Failed to fetch dynamically imported module",
 * Firefox "error loading dynamically imported module", Safari "Importing a module script failed",
 * Vite "Unable to preload CSS". A bare `TypeError` is not enough: a feature that throws one while
 * rendering ("x is undefined") is a render error, and a retry would not help it.
 */
const IMPORT_FAILURE_MESSAGE =
  /dynamically imported module|importing a module script failed|unable to preload|failed to fetch/i;

/** A dynamic-import failure, as opposed to an error thrown while the feature renders. */
export function classifyFeatureError(error: unknown): FeatureFailureCategory {
  if (!(error instanceof Error)) return 'RENDER_ERROR';
  if (error.name === 'ChunkLoadError') return 'CHUNK_LOAD_FAILED';
  return IMPORT_FAILURE_MESSAGE.test(error.message) ? 'CHUNK_LOAD_FAILED' : 'RENDER_ERROR';
}

export function buildFeatureErrorLog(
  feature: FeatureName,
  error: unknown,
  correlationId: string,
): LogEntry & {
  event: 'feature.error';
  feature: FeatureName;
  correlationId: string;
  failureCategory: FeatureFailureCategory;
  errorName: string;
} {
  return {
    level: 'error',
    event: 'feature.error',
    feature,
    correlationId,
    failureCategory: classifyFeatureError(error),
    errorName: error instanceof Error ? error.name : 'NonError',
  };
}
