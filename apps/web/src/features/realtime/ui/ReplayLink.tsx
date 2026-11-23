// "Open replay" (6.3, 13.7): a router link to `/projects/{projectId}/playback?runId={runId}`.
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { Icon, buttonClass, useT } from '../../../shared';

export function replayHref(projectId: string, runId: string): string {
  return `/projects/${encodeURIComponent(projectId)}/playback?runId=${encodeURIComponent(runId)}`;
}

export function ReplayLink(props: { projectId: string; runId: string }): ReactElement {
  const t = useT();
  return (
    <Link
      to={replayHref(props.projectId, props.runId)}
      className={buttonClass('primary', 'w-fit gap-2 no-underline')}
    >
      <Icon name="play" />
      {t('realtime.openReplay')}
    </Link>
  );
}
