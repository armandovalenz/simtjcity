// A feature route element: reads `:projectId` (and `:runId`) from the URL and hosts the
// Feature_Module inside its Feature_Boundary, passing `FeatureEntryProps` (Requirements 4.1, 12.1).
import type { ReactElement } from 'react';
import { useParams } from 'react-router';
import { FeatureBoundary } from './FeatureBoundary';
import { FEATURES } from './registry';
import type { FeatureName } from './retryable-lazy';

export function FeatureRoute(props: { readonly feature: FeatureName }): ReactElement {
  const { projectId = '', runId } = useParams();
  return (
    <FeatureBoundary
      key={`${projectId}/${runId ?? ''}`}
      feature={props.feature}
      entry={FEATURES[props.feature]}
      projectId={projectId}
      {...(runId === undefined ? {} : { runId })}
    />
  );
}
