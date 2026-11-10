// Sign_In_Page (Requirements 1.1, 1.3, 1.4, 1.6, 1.7, 1.19). One native button, no credential input
// and no sign-up, password or reset flow: Managed_Login handles the email code.
import type { ReactElement } from 'react';
import { useLocation } from 'react-router';
import { useT } from '../../shared/i18n/i18n';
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
  const location = useLocation();
  const failure = readFailure(location.state);
  const onSignIn = (): void => {
    const returnTo = (storage ?? window.sessionStorage).getItem(RETURN_TO_KEY);
    void auth.signIn(returnTo ?? DEFAULT_RETURN_TARGET);
  };
  return (
    <>
      <h1>{t('titles.signIn')}</h1>
      {failure === null ? null : (
        <div role="alert">
          <p>{t(failure.kind === 'accessDenied' ? 'auth.accessDenied' : 'auth.callbackFailed')}</p>
          <p>{t('errors.reference', { correlationId: failure.correlationId })}</p>
        </div>
      )}
      <button type="button" onClick={onSignIn}>
        {t('auth.signInButton')}
      </button>
    </>
  );
}
