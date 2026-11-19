// Primary_Navigation (Requirements 10.1, 17.11). Links for `visibleTabs(role)`.
import type { Role } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { NavLink } from 'react-router';
import { useT, type MessageKey } from '../../shared/i18n/i18n';
import { visibleTabs } from '../guard/route-decision';
import { ROUTE_PERMISSION_TABLE, type ShellRouteId, type TabId } from '../guard/route-permissions';

const TAB_ROUTE: Readonly<Record<TabId, ShellRouteId>> = {
  overview: 'overview',
  plan: 'editor',
  simulate: 'playback',
  compare: 'comparison',
  members: 'members',
};

const TAB_LABEL: Readonly<Record<TabId, MessageKey>> = {
  overview: 'nav.overview',
  plan: 'nav.plan',
  simulate: 'nav.simulate',
  compare: 'nav.compare',
  members: 'nav.members',
};

export function tabPath(tab: TabId, projectId: string): string {
  return ROUTE_PERMISSION_TABLE[TAB_ROUTE[tab]].path.replace(
    ':projectId',
    encodeURIComponent(projectId),
  );
}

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
          <li key={tab}>
            <NavLink
              to={tabPath(tab, projectId)}
              end={tab === 'overview'}
              className="inline-flex min-h-11 items-center rounded-t-md px-4 text-sm font-medium leading-6 text-muted no-underline hover:bg-overlay hover:text-on-surface aria-[current=page]:bg-overlay aria-[current=page]:text-on-surface aria-[current=page]:shadow-[inset_0_-2px_0_var(--focus-ring)]"
            >
              {t(TAB_LABEL[tab])}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
