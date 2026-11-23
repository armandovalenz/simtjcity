// Primary_Navigation (Requirements 10.1, 17.11). Links for `visibleTabs(role)`.
import type { Role } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { NavLink } from 'react-router';
import { useT, type MessageKey } from '../../shared/i18n/i18n';
import { visibleTabs } from '../guard/route-decision';
import type { TabId } from '../guard/route-permissions';
import { Icon, type IconName } from '../../shared/icons';
import { tabPath } from '../paths';

const TAB_LABEL: Readonly<Record<TabId, MessageKey>> = {
  overview: 'nav.overview',
  plan: 'nav.plan',
  simulate: 'nav.simulate',
  compare: 'nav.compare',
  members: 'nav.members',
};

const TAB_ICON: Readonly<Record<TabId, IconName>> = {
  overview: 'layout-dashboard',
  plan: 'map',
  simulate: 'box',
  compare: 'git-compare',
  members: 'users',
};
export { tabPath };

export interface PrimaryNavProps {
  role: Role | null;
  /** The project the tabs belong to; without one there is nothing to link to. */
  projectId: string | null;
}

export function PrimaryNav({ role, projectId }: PrimaryNavProps): ReactElement | null {
  const t = useT();
  if (projectId === null) return null;
  const tabs = visibleTabs(role);
  if (tabs.length === 0) return null;
  return (
    <nav aria-label={t('nav.primary')}>
      <ul className="m-0 flex list-none gap-1 p-0">
        {tabs.map((tab) => (
          <li key={tab} className={tab === 'members' ? 'ml-4' : undefined}>
            <NavLink
              to={tabPath(tab, projectId)}
              end={tab === 'overview'}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-t-md px-4 text-sm font-medium leading-6 text-muted no-underline hover:bg-hover hover:text-on-surface aria-[current=page]:text-primary aria-[current=page]:shadow-[inset_0_-3px_0_var(--primary)]"
            >
              <Icon name={TAB_ICON[tab]} />
              {t(TAB_LABEL[tab])}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
