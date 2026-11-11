// Entry of the `comparison` Feature_Module. The web shell discovers it with
// `import.meta.glob('../../features/*/index.tsx')` (app/features/registry.ts) and expects a default
// export: the route component, with props `FeatureEntryProps`. Comparison exports nothing else.
import type { ReactElement } from 'react';
import { useT } from '../../shared';
import { ComparisonRoutes } from './views/ComparisonRoutes';

export interface ComparisonFeatureProps {
  projectId: string;
  runId?: string;
  /** The removed Scenarios tab (SC-7): the feature shows only the not-found text. */
  entry?: 'scenarios';
}

export default function ComparisonFeature(props: ComparisonFeatureProps): ReactElement {
  const t = useT();
  if (props.entry === 'scenarios') return <p>{t('common.notFound')}</p>;
  // The scenario and run page contracts do not exist yet (G-08), so there is no production
  // RunSource. Listing and opening comparisons work; run selection says it is unavailable.
  return <ComparisonRoutes projectId={props.projectId} runSource={null} />;
}
