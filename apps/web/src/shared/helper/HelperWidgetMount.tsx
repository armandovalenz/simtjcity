// Mounts the AI Helper when the signed-in user may use it in the active project.
import type { ReactElement } from 'react';
import { useOptionalApiClient } from '../api/use-api-client';
import { useCan } from '../session/permission-check';
import { HelperWidget } from './HelperWidget';

/**
 * TODO(contracts follow-up): there is no `ai:helper` permission in `@simtj/contracts` yet.
 * Until one exists the gate is authenticated membership of the active project, which is what
 * `project.view` expresses (a role is set and the project is in the Visible_Project set). Replace
 * `'project.view'` with the Helper permission when contracts adds it. The server enforces access
 * either way; this only hides a control the user could not use.
 */
const HELPER_PERMISSION = 'project.view' as const;

export function HelperWidgetMount({
  projectId,
}: {
  readonly projectId: string;
}): ReactElement | null {
  const client = useOptionalApiClient();
  const allowed = useCan(HELPER_PERMISSION);
  if (client === null || !allowed) return null;
  return <HelperWidget client={client} projectId={projectId} />;
}
