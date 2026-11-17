// Header (Requirements 10.1, 11.2, 17.15). It scrolls horizontally below 1,280 px so "Sign out"
// stays reachable. The `noRole` variant keeps only the language switcher and the Account_Menu.
import type { Role } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { useT } from '../../shared/i18n/i18n';
import { Brand } from './Brand';
import { AccountMenu } from './AccountMenu';
import { LanguageSwitcher } from './LanguageSwitcher';
import { PrimaryNav } from './PrimaryNav';

export interface HeaderProps {
  variant: 'full' | 'noRole';
  role: Role | null;
  projectId: string | null;
  onSignOut: () => void;
}

export function Header({ variant, role, projectId, onSignOut }: HeaderProps): ReactElement {
  const t = useT();
  return (
    <header className="flex min-w-0 items-center gap-6 whitespace-nowrap border-b border-line bg-raised px-6 py-2 text-on-surface max-[1279px]:overflow-x-auto">
      <Brand label={t('common.appName')} />
      {variant === 'full' ? <PrimaryNav role={role} projectId={projectId} /> : null}
      <div className="ml-auto flex items-center gap-4">
        <LanguageSwitcher />
        <AccountMenu onSignOut={onSignOut} />
      </div>
    </header>
  );
}
