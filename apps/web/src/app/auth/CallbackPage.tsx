// Callback page (Requirements 1.3, 1.8, 1.20, 3.1): runs `completeCallback` once and shows the
// loading state meanwhile. Success goes to the stored return target; failure goes to `/sign-in`
// with the outcome in router state, which `SignInPage` shows with its Correlation_Id.
import { useEffect, useRef, type ReactElement } from 'react';
import { useNavigate } from 'react-router';
import { useT } from '../../shared/i18n/i18n';
import { useAppServices } from '../app-context';
import type { SignInFailure } from './SignInPage';

export function CallbackPage(): ReactElement {
  const t = useT();
  const { auth } = useAppServices();
  const navigate = useNavigate();
  // The pending item is consumed by the first call, so a StrictMode re-run must not call again.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void auth.completeCallback(new URLSearchParams(window.location.search)).then((outcome) => {
      if (outcome.kind === 'signedIn') {
        void navigate(outcome.returnTo, { replace: true });
        return;
      }
      const failure: SignInFailure = { kind: outcome.kind, correlationId: outcome.correlationId };
      void navigate('/sign-in', { replace: true, state: { failure } });
    });
  }, [auth, navigate]);

  return (
    <>
      <h1>{t('titles.callback')}</h1>
      <p role="status">{t('auth.signingIn')}</p>
    </>
  );
}
