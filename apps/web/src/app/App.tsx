// App: the provider stack around the routes. `bootstrap.ts` creates every handle and passes it in,
// so this file holds no state of its own.
import { useEffect, type ReactElement } from 'react';
import { BrowserRouter, MemoryRouter, useNavigate, type NavigateFunction } from 'react-router';
import { LoggerProvider } from '../shared/logging/use-logger';
import type { ClientLogger } from '../shared/logging/types';
import { ApiClientProvider } from '../shared/api/use-api-client';
import type { ApiClient } from '../shared/api/api-client';
import { RuntimeConfigProvider, type RuntimeConfig } from '../shared/config/runtime-config';
import { I18nProvider, type LocaleEnvironment } from '../shared/i18n/i18n';
import { AppServicesProvider, type AppServices } from './app-context';
import { AppRoutes } from './routes';

export interface AppProps {
  readonly config: RuntimeConfig;
  readonly logger: ClientLogger;
  readonly api: ApiClient;
  readonly services: AppServices;
  /** Lets the Auth_Module's `goToSignIn` use the router. */
  readonly navigateRef: { current: NavigateFunction | null };
  /** Tests only: a memory router at these entries instead of the browser history. */
  readonly initialEntries?: readonly string[];
  readonly localeEnvironment?: LocaleEnvironment;
}

function NavigateBridge(props: { readonly target: AppProps['navigateRef'] }): null {
  const navigate = useNavigate();
  const { target } = props;
  useEffect(() => {
    target.current = navigate;
    return () => {
      target.current = null;
    };
  }, [navigate, target]);
  return null;
}

export function App(props: AppProps): ReactElement {
  const { config, services, navigateRef } = props;
  const routes = (
    <>
      <NavigateBridge target={navigateRef} />
      <AppRoutes
        fallbackMode={config.fallbackMode}
        onSignOut={() => {
          void services.auth.signOut();
        }}
      />
    </>
  );
  return (
    <I18nProvider {...(props.localeEnvironment ? { environment: props.localeEnvironment } : {})}>
      <RuntimeConfigProvider config={config}>
        <LoggerProvider logger={props.logger}>
          <ApiClientProvider client={props.api}>
            <AppServicesProvider services={services}>
              {props.initialEntries ? (
                <MemoryRouter initialEntries={[...props.initialEntries]}>{routes}</MemoryRouter>
              ) : (
                <BrowserRouter>{routes}</BrowserRouter>
              )}
            </AppServicesProvider>
          </ApiClientProvider>
        </LoggerProvider>
      </RuntimeConfigProvider>
    </I18nProvider>
  );
}
