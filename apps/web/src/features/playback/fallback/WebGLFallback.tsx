// Fallbacks (Requirement 11): no WebGL2 at mount, and a lost graphics context during playback.
// Both offer "Open 2D view", a plain navigation that leaves `map.view` unchanged (11.2, 11.3).
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { useT } from '../../../shared';

export function WebGLFallback({ projectId }: { projectId: string }): ReactElement {
  const t = useT();
  return (
    <div role="alert">
      <p>{t('playback.webglUnavailable')}</p>
      <Link to={`/projects/${projectId}/editor`}>{t('playback.open2d')}</Link>
    </div>
  );
}

export function ContextLostPanel(props: { projectId: string; onReload: () => void }): ReactElement {
  const t = useT();
  return (
    <div role="alert">
      <p>{t('playback.contextLost')}</p>
      <button type="button" onClick={props.onReload}>
        {t('playback.reload3d')}
      </button>
      <Link to={`/projects/${props.projectId}/editor`}>{t('playback.open2d')}</Link>
    </div>
  );
}
