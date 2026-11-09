// retryableLazy (Requirement 4.6, R-04): `React.lazy` caches a rejected import promise forever.
// `reset()` builds a new lazy component so a retry runs `import()` again.
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { FeatureName } from '../../shared/events/event-map';

export type { FeatureName };

export interface FeatureEntryProps {
  projectId: string;
  runId?: string;
}

export interface RetryableLazy {
  /** The current lazy component; a new object after every `reset()`. */
  readonly Component: LazyExoticComponent<ComponentType<FeatureEntryProps>>;
  reset(): void;
}

export function retryableLazy(
  loader: () => Promise<{ default: ComponentType<FeatureEntryProps> }>,
): RetryableLazy {
  let current = lazy(loader);
  return {
    get Component() {
      return current;
    },
    reset() {
      current = lazy(loader);
    },
  };
}
