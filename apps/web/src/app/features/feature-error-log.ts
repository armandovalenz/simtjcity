// The Feature_Boundary log entry (Requirement 12.4): no message, no stack, no component stack.
import type { LogEntry } from '../../shared/logging/types';
import type { FeatureName } from './retryable-lazy';

export type FeatureFailureCategory = 'CHUNK_LOAD_FAILED' | 'RENDER_ERROR';

/** A dynamic-import failure is a `TypeError` (Chrome, Firefox) or a Vite preload error. */
export function classifyFeatureError(error: unknown): FeatureFailureCategory {
  if (error instanceof TypeError) return 'CHUNK_LOAD_FAILED';
  if (error instanceof Error && error.name === 'ChunkLoadError') return 'CHUNK_LOAD_FAILED';
  if (error instanceof Error && /dynamically imported module|preload/i.test(error.message)) {
    return 'CHUNK_LOAD_FAILED';
  }
  return 'RENDER_ERROR';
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
