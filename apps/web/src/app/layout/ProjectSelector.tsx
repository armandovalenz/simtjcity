// Project selector (design 01 app bar): the second crumb after the brand ("SimTJ City / project"),
// a ghost link to the project list, which is the one place a project is chosen. A link, not a
// menu, so it needs no extra keyboard handling. Long names truncate; the accessible name is the
// project name plus "Change project".
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { Icon } from '../../shared/icons';
import { useT } from '../../shared/i18n/i18n';
import { Tooltip, cx } from '../../shared/ui';
import { HOME_PATH } from '../paths';
import { HEADER_GHOST } from './header-classes';

export function ProjectSelector({ name }: { readonly name: string | null }): ReactElement {
  const t = useT();
  return (
    <Tooltip label={t('nav.changeProject')} className="min-w-0">
      <Link
        to={HOME_PATH}
        data-tour="project-selector"
        className={cx(HEADER_GHOST, 'min-w-0 max-w-60 gap-1.5 px-2')}
      >
        <span className="min-w-0 truncate">{name ?? t('projects.pickerHeading')}</span>
        <Icon name="chevrons-up-down" size={14} className="text-muted" />
        <span className="sr-only">{t('nav.changeProject')}</span>
      </Link>
    </Tooltip>
  );
}
