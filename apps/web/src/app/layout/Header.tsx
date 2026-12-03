// Header (Requirements 10.1, 11.2, 17.15; design 01/02 top bar). One sticky 56 px row, in DOM and
// visual order: the context (brand home link / project selector, read as a breadcrumb), the
// Primary_Navigation (overview, the numbered workflow steps, members), then the utilities
// (language, account). It scrolls horizontally below 1,280 px so "Sign out" stays reachable. The
// `noRole` variant keeps only the language switcher and the Account_Menu.
//
// Omitted on purpose, with no backing data or endpoint: global search, notifications, help and
// settings buttons. See `DESIGN_CONFORMANCE.md`.
import type { Role } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { useT } from '../../shared/i18n/i18n';
import { Tooltip, cx } from '../../shared/ui';
import { HOME_PATH } from '../paths';
import { Brand } from './Brand';
import { AccountMenu } from './AccountMenu';
import { HEADER_GHOST } from './header-classes';
import { LanguageSwitcher } from './LanguageSwitcher';
import { PrimaryNav } from './PrimaryNav';
import { ProjectSelector } from './ProjectSelector';

export interface HeaderProps {
  variant: 'full' | 'noRole';
  role: Role | null;
  projectId: string | null;
  /** The loaded project's name, once known. */
  projectName?: string | null;
  onSignOut: () => void;
}

export function Header({
  variant,
  role,
  projectId,
  projectName = null,
  onSignOut,
}: HeaderProps): ReactElement {
  const t = useT();
  const showProject = variant === 'full' && projectId !== null;
  return (
    <header
      data-app-header=""
      className="sticky top-0 z-(--z-header) min-w-0 whitespace-nowrap border-b border-line bg-surface text-on-surface max-[1279px]:overflow-x-auto"
    >
      <div className="flex h-14 min-w-0 items-center gap-4 px-4">
        <div className="flex min-w-0 items-center gap-1">
          {/* The logo and name are the home link: the project list (see `paths.ts`). */}
          <Tooltip label={t('nav.home')} className="shrink-0">
            <Link
              to={HOME_PATH}
              aria-label={t('nav.homeLink')}
              className={cx(HEADER_GHOST, 'px-1.5')}
            >
              <Brand label={t('common.appName')} />
            </Link>
          </Tooltip>
          {showProject ? (
            <>
              {/* Breadcrumb separator: a slanted hairline, drawn in CSS. */}
              <span
                aria-hidden="true"
                className="mx-1 h-5 w-px shrink-0 rotate-[20deg] bg-line-strong"
              />
              <ProjectSelector name={projectName} />
            </>
          ) : null}
        </div>
        {showProject ? <PrimaryNav role={role} projectId={projectId} /> : null}
        <div data-tour="account" className="ml-auto flex shrink-0 items-center gap-2">
          <LanguageSwitcher />
          <AccountMenu onSignOut={onSignOut} />
        </div>
      </div>
    </header>
  );
}
