// Header (Requirements 10.1, 11.2, 17.15; design 01/02 top bar). Two rows: the app bar (brand,
// project selector, language, account) and the secondary navigation tabs. It scrolls horizontally
// below 1,280 px so "Sign out" stays reachable. The `noRole` variant keeps only the language
// switcher and the Account_Menu.
//
// Omitted on purpose, with no backing data or endpoint: global search, notifications, help and
// settings buttons. See `DESIGN_CONFORMANCE.md`.
import type { Role } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { useT } from '../../shared/i18n/i18n';
import { Tooltip } from '../../shared/ui';
import { HOME_PATH } from '../paths';
import { Brand } from './Brand';
import { AccountMenu } from './AccountMenu';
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
      className="relative z-(--z-header) min-w-0 whitespace-nowrap border-b border-line bg-surface text-on-surface max-[1279px]:overflow-x-auto"
    >
      <div className="flex min-w-0 items-center gap-4 px-6 py-2">
        {/* The logo and name are the home link: the project list (see `paths.ts`). */}
        <Tooltip label={t('nav.home')}>
          <Link
            to={HOME_PATH}
            aria-label={t('nav.homeLink')}
            className="inline-flex rounded-md no-underline"
          >
            <Brand label={t('common.appName')} />
          </Link>
        </Tooltip>
        {showProject ? <ProjectSelector name={projectName} /> : null}
        <div className="ml-auto flex items-center gap-4">
          <LanguageSwitcher />
          <AccountMenu onSignOut={onSignOut} />
        </div>
      </div>
      {variant === 'full' && projectId !== null ? (
        <div className="border-t border-line px-6">
          <PrimaryNav role={role} projectId={projectId} />
        </div>
      ) : null}
    </header>
  );
}
