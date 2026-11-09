// Header (Requirements 10.1, 11.2, 17.15). It scrolls horizontally below 1,280 px so "Sign out"
// stays reachable. The `noRole` variant keeps only the language switcher and the Account_Menu.
import type { Role } from '@simtj/contracts';
import type { ReactElement } from 'react';
import { useT } from '../../shared/i18n/i18n';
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
    <header
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '24px',
        minWidth: 0,
        overflowX: 'auto',
        whiteSpace: 'nowrap',
        background: 'var(--surface-raised)',
        color: 'var(--on-surface)',
      }}
    >
      <strong>{t('common.appName')}</strong>
      {variant === 'full' ? <PrimaryNav role={role} projectId={projectId} /> : null}
      <LanguageSwitcher />
      <AccountMenu onSignOut={onSignOut} />
    </header>
  );
}
