// Fallbacks (Requirement 11): no WebGL2 at mount, and a lost graphics context during playback.
// Both offer "Open 2D view", a plain navigation that leaves `map.view` unchanged (11.2, 11.3).
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { editorHref } from '../editor-link';
import { Banner, Button, buttonClass, useT } from '../../../shared';

export function WebGLFallback({
  projectId,
  editorHref: href,
}: {
  projectId: string;
  editorHref?: string;
}): ReactElement {
  const t = useT();
  return (
    <Banner tone="danger" className="flex flex-wrap items-center gap-3">
      <p className="m-0">{t('playback.webglUnavailable')}</p>
      <Link to={href ?? editorHref(projectId)} className={buttonClass('secondary')}>
        {t('playback.open2d')}
      </Link>
    </Banner>
  );
}

export function ContextLostPanel(props: {
  projectId: string;
  editorHref?: string;
  onReload: () => void;
}): ReactElement {
  const t = useT();
  return (
    <Banner tone="danger" className="flex flex-wrap items-center gap-3">
      <p className="m-0">{t('playback.contextLost')}</p>
      <Button variant="primary" onClick={props.onReload}>
        {t('playback.reload3d')}
      </Button>
      <Link
        to={props.editorHref ?? editorHref(props.projectId)}
        className={buttonClass('secondary')}
      >
        {t('playback.open2d')}
      </Link>
    </Banner>
  );
}
