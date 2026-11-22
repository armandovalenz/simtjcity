// Feature_Boundary (Requirements 4.6, 12.1 to 12.4): a class error boundary around <Suspense> and the
// lazy Feature_Module. Only this subtree is replaced; the header, Label_Bar and navigation stay.
// The fallback shows the message, the reference and one action: no success indicator, no cached
// result, no placeholder metric (12.3).
import { Component, Suspense, type ReactElement, type ReactNode } from 'react';
import { useT } from '../../shared/i18n/i18n';
import { newCorrelationId } from '../../shared/ids';
import { Banner, Button } from '../../shared/ui';
import { useLogger } from '../../shared/logging/use-logger';
import type { ClientLogger } from '../../shared/logging/types';
import {
  buildFeatureErrorLog,
  classifyFeatureError,
  type FeatureFailureCategory,
} from './feature-error-log';
import type { FeatureEntryProps, FeatureName, RetryableLazy } from './retryable-lazy';

interface Failure {
  readonly category: FeatureFailureCategory;
  readonly correlationId: string;
}

interface BoundaryProps {
  readonly feature: FeatureName;
  readonly logger: ClientLogger;
  readonly renderFailure: (failure: Failure, act: () => void) => ReactNode;
  readonly onAct: (failure: Failure) => void;
  /** Called on every render so a `reset()` lazy component is picked up after a retry. */
  readonly renderChildren: () => ReactNode;
}

interface BoundaryState {
  readonly failure: Failure | null;
  /** Bumped by the action so the subtree remounts. */
  readonly attempt: number;
}

class Boundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failure: null, attempt: 0 };

  static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
    return {
      failure: { category: classifyFeatureError(error), correlationId: newCorrelationId() },
    };
  }

  override componentDidCatch(error: unknown): void {
    // The component stack is dropped on purpose: it can hold local file paths (12.4).
    const failure = this.state.failure;
    this.props.logger.log(
      buildFeatureErrorLog(this.props.feature, error, failure?.correlationId ?? newCorrelationId()),
    );
  }

  private readonly act = (): void => {
    const failure = this.state.failure;
    if (failure === null) return;
    this.props.onAct(failure);
    this.setState((s) => ({ failure: null, attempt: s.attempt + 1 }));
  };

  override render(): ReactNode {
    const { failure, attempt } = this.state;
    if (failure !== null) return this.props.renderFailure(failure, this.act);
    return <Fragment key={attempt}>{this.props.renderChildren()}</Fragment>;
  }
}

function Fragment(props: { readonly children?: ReactNode }): ReactElement {
  return <>{props.children}</>;
}

export interface FeatureBoundaryProps extends FeatureEntryProps {
  readonly feature: FeatureName;
  readonly entry: RetryableLazy;
}

export function FeatureBoundary({
  feature,
  entry,
  ...entryProps
}: FeatureBoundaryProps): ReactElement {
  const t = useT();
  const logger = useLogger();
  return (
    <Boundary
      feature={feature}
      logger={logger}
      onAct={(failure) => {
        if (failure.category === 'CHUNK_LOAD_FAILED') entry.reset();
      }}
      renderChildren={() => {
        // Read at render time: `reset()` replaces the lazy component object.
        const FeatureComponent = entry.Component;
        return (
          <Suspense fallback={<p className="p-6 text-muted">{t('common.loading')}</p>}>
            <FeatureComponent {...entryProps} />
          </Suspense>
        );
      }}
      renderFailure={(failure, act) => (
        <Banner tone="danger" className="m-6">
          <p className="m-0 font-medium">
            {failure.category === 'CHUNK_LOAD_FAILED'
              ? t('common.viewFailedToLoad')
              : t('common.viewFailed')}
          </p>
          <p className="m-0 mt-2 font-mono text-xs text-muted">
            {t('errors.reference', { correlationId: failure.correlationId })}
          </p>
          <Button className="mt-3" onClick={act}>
            {failure.category === 'CHUNK_LOAD_FAILED' ? t('common.retry') : t('common.reloadView')}
          </Button>
        </Banner>
      )}
    />
  );
}
