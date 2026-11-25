// Project selector (design 01 app bar): shows the current project and links to the project list,
// which is the one place a project is chosen. A link, not a menu, so it needs no extra keyboard
// handling.
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { Icon } from '../../shared/icons';
import { useT } from '../../shared/i18n/i18n';
import { Tooltip } from '../../shared/ui';
import { HOME_PATH } from '../paths';

export function ProjectSelector({ name }: { readonly name: string | null }): ReactElement {
  const t = useT();
  return (
    <Tooltip label={t('nav.changeProject')}>
      <Link
        to={HOME_PATH}
        className="inline-flex min-h-9 max-w-xs items-center gap-2 rounded-md border border-line px-3 text-sm font-medium text-on-surface no-underline hover:bg-hover"
      >
        <Icon name="folder" />
        <span className="truncate">{name ?? t('projects.pickerHeading')}</span>
        <Icon name="chevrons-up-down" size={14} />
        <span className="sr-only">{t('nav.changeProject')}</span>
      </Link>
    </Tooltip>
  );
}
