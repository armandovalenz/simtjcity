// Entry of the `comparison` Feature_Module. The web shell discovers it with
// `import.meta.glob('../../features/*/index.tsx')` (app/features/registry.ts) and expects a default
// export: the route component, with props `FeatureEntryProps`. Comparison exports nothing else.
import { useMemo, type ReactElement } from 'react';
import { useApiClient, useT } from '../../shared';
import { createApiRunSource } from './api/run-source';
import { ComparisonRoutes } from './views/ComparisonRoutes';

export interface ComparisonFeatureProps {
  projectId: string;
  runId?: string;
  /** The removed Scenarios tab (SC-7): the feature shows only the not-found text. */
  entry?: 'scenarios';
}

export default function ComparisonFeature(props: ComparisonFeatureProps): ReactElement {
  const t = useT();
  const api = useApiClient();
  const { projectId } = props;
  const runSource = useMemo(() => createApiRunSource(api, projectId), [api, projectId]);
  if (props.entry === 'scenarios') return <p>{t('common.notFound')}</p>;
  // Run selection reads the real scenario and run list routes through the Api_Client.
  return <ComparisonRoutes projectId={props.projectId} runSource={runSource} />;
}
