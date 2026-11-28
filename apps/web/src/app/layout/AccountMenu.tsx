// Account_Menu (Requirements 1.14, 1.17, 1.18, 17.9, 19.1, 19.2). A disclosure button with a list.
// The menu stays in the DOM and is hidden while closed, so "Sign out" is always present.
import { useId, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { useT } from '../../shared/i18n/i18n';
import { useCurrentRole, useSessionClaims } from '../../shared/session/permission-check';
import { Icon } from '../../shared/icons';
import { Button, useAnchoredPosition } from '../../shared/ui';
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
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const position = useAnchoredPosition(open, button);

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

  // The menu is in a portal, so it is not next to the button in the tab order: Tab from the button
  // enters the menu, and Tab past its last control (or Shift+Tab before its first) returns to the
  // button and closes it.
  const focusables = (): HTMLElement[] =>
    Array.from(
      menu.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? [],
    );
  const onButtonTab = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== 'Tab' || event.shiftKey || !open) return;
    const first = focusables()[0];
    if (first === undefined) return;
    event.preventDefault();
    first.focus();
  };
  const onMenuTab = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Tab') return;
    const items = focusables();
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.shiftKey && at <= 0) {
      event.preventDefault();
      button.current?.focus();
    } else if (!event.shiftKey && at === items.length - 1) {
      event.preventDefault();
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
        onKeyDown={onButtonTab}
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
      {createPortal(
        <div
          ref={menu}
          id={menuId}
          hidden={!open}
          style={position}
          onKeyDown={onMenuTab}
          className="w-72 max-w-[calc(100vw-1rem)] rounded-lg border border-line bg-raised p-3 shadow-overlay"
        >
          <ul className="m-0 flex list-none flex-col gap-1 whitespace-normal p-0 break-words">
            {claims?.name === undefined ? null : <li className="font-medium">{claims.name}</li>}
            {claims?.email === undefined ? null : <li className="text-muted">{claims.email}</li>}
            <li className="text-muted">{t(role === null ? 'roles.none' : `roles.${role}`)}</li>
            {claims?.origin === 'managedLogin' ? (
              <li className="text-muted">
                {t(
                  claims.signInMethod === 'password'
                    ? 'auth.signedInWithPassword'
                    : 'auth.signedInWithEmailCode',
                )}
              </li>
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
        </div>,
        document.body,
      )}
    </div>
  );
}
