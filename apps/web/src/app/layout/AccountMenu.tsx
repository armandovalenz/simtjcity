// Account_Menu (Requirements 1.14, 1.17, 1.18, 17.9, 19.1, 19.2). A disclosure button with a list.
// The menu stays in the DOM and is hidden while closed, so "Sign out" is always present.
import { useId, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Link } from 'react-router';
import { useT } from '../../shared/i18n/i18n';
import { useCurrentRole, useSessionClaims } from '../../shared/session/permission-check';
import { decideRoute } from '../guard/route-decision';
import { ADMIN_ROUTE } from '../guard/route-permissions';

export interface AccountMenuProps {
  onSignOut: () => void;
}

export function AccountMenu({ onSignOut }: AccountMenuProps): ReactElement {
  const t = useT();
  const claims = useSessionClaims();
  const role = useCurrentRole();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const close = (): void => {
    setOpen(false);
    button.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      close();
    }
  };

  const canManageUsers = decideRoute(role, ADMIN_ROUTE.permission) === 'render';

  return (
    <div onKeyDown={onKeyDown} style={{ position: 'relative' }}>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        {t('nav.accountMenu')}
      </button>
      <div id={menuId} hidden={!open}>
        <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
          {claims?.name === undefined ? null : <li>{claims.name}</li>}
          {claims?.email === undefined ? null : <li>{claims.email}</li>}
          <li>{t(role === null ? 'roles.none' : `roles.${role}`)}</li>
          {claims?.origin === 'managedLogin' ? <li>{t('auth.signedInWithEmailCode')}</li> : null}
          {canManageUsers ? (
            <li>
              <Link
                to={ADMIN_ROUTE.path}
                onClick={() => {
                  setOpen(false);
                }}
              >
                {t('nav.users')}
              </Link>
            </li>
          ) : null}
          <li>
            <button type="button" onClick={onSignOut}>
              {t('common.signOut')}
            </button>
          </li>
        </ul>
      </div>
    </div>
  );
}
