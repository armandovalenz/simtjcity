// Mounts the AI Helper when the signed-in user holds `helper.use` in the active project.
// The conversation lives in the widget, in memory only. The shell keeps one widget while the user
// moves between pages of a project (playback, comparison, editor), so a card drafted on one page
// can be decided in the editor. The key starts a new conversation for another project or user.
import type { ReactElement } from 'react';
import { useOptionalApiClient } from '../api/use-api-client';
import { useCan, useSessionClaims } from '../session/permission-check';
import { HelperWidget } from './HelperWidget';

/** `helper.use` is granted to all four roles (DC-54); the server enforces it too. */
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
  const userSub = useSessionClaims()?.userSub ?? '';
  if (client === null || !allowed) return null;
  return (
    <HelperWidget
      key={JSON.stringify([userSub, projectId])}
      client={client}
      projectId={projectId}
      {...(routeId === undefined ? {} : { routeId })}
    />
  );
}
