// Primary_Navigation (Requirements 10.1, 17.11). Links for `visibleTabs(role)`, in that order.
// The overview and members links are plain items; the three workflow tabs (plan, simulate,
// compare) read as a connected stepper: a number badge, the label, and a chevron between steps.
// Groups are split by a hairline. Every item is a link; the current one has `aria-current="page"`,
// a filled badge (steps), a stronger weight and a primary underline on the header's bottom edge.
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

/** Icons for the tabs that are not steps; a step shows its number badge instead. */
const TAB_ICON: Readonly<Partial<Record<TabId, IconName>>> = {
  overview: 'layout-dashboard',
  members: 'users',
};

/** Workflow position of the stepper tabs. Other tabs are not steps. */
const STEP_NUMBER: Readonly<Partial<Record<TabId, number>>> = { plan: 1, simulate: 2, compare: 3 };
export { tabPath };

/** The catalog labels carry the step number ("1. Plan 2D"); the badge shows it, so the visible
 *  text drops it. The full label stays the accessible name. */
function withoutStepNumber(label: string): string {
  return label.replace(/^\s*\d+\s*[.)]\s*/u, '');
}

// The link is a 36 px pill centred in the 56 px header row; `after:-bottom-2.5` (10 px) puts the
// current-page underline on the row's bottom edge, just above the header's hairline border.
const ITEM =
  'group relative inline-flex h-9 items-center gap-2 rounded-md px-2.5 text-sm font-medium text-muted no-underline hover:bg-hover hover:text-on-surface aria-[current=page]:font-semibold aria-[current=page]:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-safe:transition-colors motion-safe:duration-150 after:pointer-events-none after:absolute after:inset-x-2.5 after:-bottom-2.5 after:h-0.5 after:scale-x-0 after:rounded-full after:bg-primary aria-[current=page]:after:scale-x-100 motion-safe:after:transition-transform motion-safe:after:duration-150';

const BADGE =
  'grid size-5 shrink-0 place-items-center rounded-full border border-line-strong text-xs font-semibold tabular-nums text-muted group-hover:text-on-surface group-aria-[current=page]:border-primary group-aria-[current=page]:bg-primary group-aria-[current=page]:text-on-primary motion-safe:transition-colors motion-safe:duration-150';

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
    <>
      {/* Hairline between the breadcrumb context and the navigation. */}
      <span aria-hidden="true" className="h-6 w-px shrink-0 bg-line" />
      <nav aria-label={t('nav.primary')} className="shrink-0">
        <ul className="m-0 flex list-none items-center gap-1 p-0">
          {tabs.map((tab, index) => {
            const step = STEP_NUMBER[tab];
            const previous = index === 0 ? undefined : tabs[index - 1];
            const previousIsStep = previous !== undefined && STEP_NUMBER[previous] !== undefined;
            const label = t(TAB_LABEL[tab]);
            const icon = TAB_ICON[tab];
            let joint: ReactElement | null = null;
            if (previous !== undefined && step !== undefined && previousIsStep) {
              joint = <Icon name="chevron-right" size={14} className="text-line-strong" />;
            } else if (previous !== undefined) {
              joint = <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />;
            }
            return (
              <li key={tab} className="flex items-center gap-1">
                {joint}
                <NavLink
                  to={tabPath(tab, projectId)}
                  end={tab === 'overview'}
                  data-tour={`nav-${tab}`}
                  className={ITEM}
                >
                  {step === undefined ? (
                    <>
                      {icon === undefined ? null : (
                        <Icon name={icon} className="group-aria-[current=page]:text-primary" />
                      )}
                      {label}
                    </>
                  ) : (
                    <>
                      <span aria-hidden="true" className={BADGE}>
                        {step}
                      </span>
                      <span aria-hidden="true">{withoutStepNumber(label)}</span>
                      <span className="sr-only">{label}</span>
                    </>
                  )}
                </NavLink>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
