// Account_Menu (Requirements 1.14, 1.17, 1.18, 17.9, 19.1, 19.2). A disclosure button with a list.
// The menu stays in the DOM and is hidden while closed, so "Sign out" is always present.
import { useId, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Link } from 'react-router';
import { useT } from '../../shared/i18n/i18n';
import { useCurrentRole, useSessionClaims } from '../../shared/session/permission-check';
import { Icon } from '../../shared/icons';
import { Button } from '../../shared/ui';
import { decideRoute } from '../guard/route-decision';
import { ADMIN_ROUTE } from '../guard/route-permissions';
import { ABOUT_PATH } from '../paths';

export interface AccountMenuProps {
  onSignOut: () => void;
}

function initials(source: string | undefined): string {
  const words = (source ?? '').split(/[\s@.]+/u).filter((w) => w !== '');
  return words
    .slice(0, 2)
    .map((w) => Array.from(w)[0] ?? '')
    .join('')
    .toUpperCase();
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
    <div onKeyDown={onKeyDown} className="relative">
      <Button
        ref={button}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <span
          aria-hidden="true"
          className="grid size-6 place-items-center rounded-full bg-primary text-xs font-semibold text-on-primary"
        >
          {initials(claims?.name ?? claims?.email)}
        </span>
        {t('nav.accountMenu')}
        <Icon name="chevron-down" size={14} />
      </Button>
      <div
        id={menuId}
        hidden={!open}
        className="absolute right-0 top-full z-30 mt-2 w-72 rounded-lg border border-line bg-raised p-3 shadow-overlay"
      >
        <ul className="m-0 flex list-none flex-col gap-1 whitespace-normal p-0 break-words">
          {claims?.name === undefined ? null : <li className="font-medium">{claims.name}</li>}
          {claims?.email === undefined ? null : <li className="text-muted">{claims.email}</li>}
          <li className="text-muted">{t(role === null ? 'roles.none' : `roles.${role}`)}</li>
          {claims?.origin === 'managedLogin' ? (
            <li className="text-muted">{t('auth.signedInWithEmailCode')}</li>
          ) : null}
          {canManageUsers ? (
            <li>
              <Link
                to={ADMIN_ROUTE.path}
                onClick={() => {
                  setOpen(false);
                }}
              >
                <span className="inline-flex items-center gap-2">
                  <Icon name="user-circle" />
                  {t('nav.users')}
                </span>
              </Link>
            </li>
          ) : null}
          <li>
            <Link
              to={ABOUT_PATH}
              onClick={() => {
                setOpen(false);
              }}
            >
              <span className="inline-flex items-center gap-2">
                <Icon name="info" />
                {t('nav.about')}
              </span>
            </Link>
          </li>
          <li className="mt-2">
            <Button className="w-full" icon="log-out" onClick={onSignOut}>
              {t('common.signOut')}
            </Button>
          </li>
        </ul>
      </div>
    </div>
  );
}
