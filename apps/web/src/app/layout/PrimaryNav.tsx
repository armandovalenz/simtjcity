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

/** Decorative gear; the tab's accessible name stays the text label. */
function GearIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}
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
          <li key={tab} className={tab === 'members' ? 'ml-4' : undefined}>
            <NavLink
              to={tabPath(tab, projectId)}
              end={tab === 'overview'}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-t-md px-4 text-sm font-medium leading-6 text-muted no-underline hover:bg-hover hover:text-on-surface aria-[current=page]:text-primary aria-[current=page]:shadow-[inset_0_-3px_0_var(--primary)]"
            >
              {tab === 'members' ? <GearIcon /> : null}
              {t(TAB_LABEL[tab])}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
