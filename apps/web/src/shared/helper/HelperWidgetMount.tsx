// Mounts the AI Helper when the signed-in user holds `helper.use` in the active project.
import type { ReactElement } from 'react';
import { useOptionalApiClient } from '../api/use-api-client';
import { useCan } from '../session/permission-check';
import { HelperWidget } from './HelperWidget';

/** `helper.use` is granted to Admin and Scenario Admin; the server enforces it too. */
const HELPER_PERMISSION = 'helper.use' as const;

export function HelperWidgetMount({
  projectId,
  routeId,
}: {
  readonly projectId: string;
  /** The shell route ID, so Spín can show help for the current page. */
  readonly routeId?: string;
}): ReactElement | null {
  const client = useOptionalApiClient();
  const allowed = useCan(HELPER_PERMISSION);
  if (client === null || !allowed) return null;
  return (
    <HelperWidget
      client={client}
      projectId={projectId}
      {...(routeId === undefined ? {} : { routeId })}
    />
  );
}
