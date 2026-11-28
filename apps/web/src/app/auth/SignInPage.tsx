// Sign_In_Page (Requirements 1.1, 1.3, 1.4, 1.6, 1.7, 1.19). By default one native button, no
// credential input and no sign-up or reset flow: Managed_Login handles the email code.
// Exception to D-03: when Runtime_Config `demoPasswordLogin` is true (dev only), a secondary option
// reveals a username and password form for non-deliverable demo accounts.
import { useEffect, useRef, useState, type SubmitEvent, type ReactElement } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useRuntimeConfig } from '../../shared/config/runtime-config';
import { useT } from '../../shared/i18n/i18n';
import { Banner, Button, PageHeader, Panel, TextField } from '../../shared/ui';
import { useAppServices } from '../app-context';
import { DEFAULT_RETURN_TARGET } from '../guard/return-target';
import { RETURN_TO_KEY } from './auth-module';

/** What `CallbackPage` hands over in the router state after a failed callback. */
export interface SignInFailure {
  readonly kind: 'failed' | 'accessDenied';
  readonly correlationId: string;
}

function readFailure(state: unknown): SignInFailure | null {
  if (typeof state !== 'object' || state === null) return null;
  const failure = (state as { failure?: unknown }).failure;
  if (typeof failure !== 'object' || failure === null) return null;
  const f = failure as Record<string, unknown>;
  const kind = f['kind'];
  const correlationId = f['correlationId'];
  if ((kind !== 'failed' && kind !== 'accessDenied') || typeof correlationId !== 'string') {
    return null;
  }
  return { kind, correlationId };
}

export interface SignInPageProps {
  /** Holds `simtj.auth.returnTo`; defaults to `sessionStorage`. */
  readonly storage?: Pick<Storage, 'getItem'>;
}

export function SignInPage({ storage }: SignInPageProps): ReactElement {
  const t = useT();
  const { auth } = useAppServices();
  const config = useRuntimeConfig();
  const location = useLocation();
  const navigate = useNavigate();
  const failure = readFailure(location.state);
  const demoEnabled = config.demoPasswordLogin === true;
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [passwordFailed, setPasswordFailed] = useState(false);
  const optionRef = useRef<HTMLButtonElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const focusTarget = useRef<'username' | 'password' | 'option' | null>(null);
  useEffect(() => {
    const target = focusTarget.current;
    focusTarget.current = null;
    if (target === 'username') usernameRef.current?.focus();
    else if (target === 'password') passwordRef.current?.focus();
    else if (target === 'option') optionRef.current?.focus();
  });
  const readReturnTo = (): string =>
    (storage ?? window.sessionStorage).getItem(RETURN_TO_KEY) ?? DEFAULT_RETURN_TARGET;
  const onSignIn = (): void => {
    void auth.signIn(readReturnTo());
  };
  const openPassword = (): void => {
    focusTarget.current = 'username';
    setPasswordOpen(true);
  };
  const closePassword = (): void => {
    focusTarget.current = 'option';
    setPassword('');
    setPasswordFailed(false);
    setPasswordOpen(false);
  };
  const onPasswordSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setPasswordFailed(false);
    void auth
      .signInWithPassword(username.trim(), password, readReturnTo())
      .then(
        (outcome) => outcome,
        () => ({ kind: 'failed' as const }),
      )
      .then((outcome) => {
        setPassword('');
        if (outcome.kind === 'signedIn') {
          void navigate(outcome.returnTo, { replace: true });
          return;
        }
        setBusy(false);
        setPasswordFailed(true);
        focusTarget.current = 'password';
      });
  };
  return (
    <Panel>
      <PageHeader title={t('titles.signIn')} />
      {failure === null ? null : (
        <Banner tone="danger" className="mb-4">
          <p className="m-0 font-medium">
            {t(failure.kind === 'accessDenied' ? 'auth.accessDenied' : 'auth.callbackFailed')}
          </p>
          <p className="m-0 mt-2 font-mono text-xs text-muted">
            {t('errors.reference', { correlationId: failure.correlationId })}
          </p>
        </Banner>
      )}
      <Button variant="primary" className="w-full" onClick={onSignIn}>
        {t('auth.signInButton')}
      </Button>
      {demoEnabled && !passwordOpen ? (
        <Button ref={optionRef} className="mt-3 w-full" onClick={openPassword}>
          {t('auth.passwordOption')}
        </Button>
      ) : null}
      {demoEnabled && passwordOpen ? (
        <form
          method="post"
          noValidate
          aria-labelledby="demo-password-heading"
          className="mt-6 flex flex-col gap-3"
          onSubmit={onPasswordSubmit}
        >
          <h2 id="demo-password-heading" className="m-0 text-base font-semibold">
            {t('auth.passwordHeading')}
          </h2>
          <p id="demo-password-hint" className="m-0 text-sm text-muted">
            {t('auth.passwordHint')}
          </p>
          {passwordFailed ? (
            <Banner tone="danger">
              <p id="demo-password-error" className="m-0 font-medium">
                {t('auth.passwordFailed')}
              </p>
            </Banner>
          ) : null}
          <TextField
            ref={usernameRef}
            label={t('auth.usernameLabel')}
            name="username"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            aria-invalid={passwordFailed ? true : undefined}
            aria-describedby={cxIds('demo-password-hint', passwordFailed)}
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
            }}
          />
          <TextField
            ref={passwordRef}
            label={t('auth.passwordLabel')}
            name="password"
            type="password"
            autoComplete="current-password"
            required
            aria-invalid={passwordFailed ? true : undefined}
            aria-describedby={cxIds('demo-password-hint', passwordFailed)}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
            }}
          />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" variant="primary" disabled={busy} aria-disabled={busy}>
              {busy ? t('auth.passwordSubmitting') : t('auth.passwordSubmit')}
            </Button>
            <Button onClick={closePassword}>{t('auth.passwordCancel')}</Button>
          </div>
        </form>
      ) : null}
    </Panel>
  );
}

/** The hint always describes the fields; the error joins it after a failed attempt. */
function cxIds(hintId: string, failed: boolean): string {
  return failed ? `demo-password-error ${hintId}` : hintId;
}
