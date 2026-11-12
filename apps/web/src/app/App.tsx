// App: the provider stack around the routes. `bootstrap.ts` creates every handle and passes it in,
// so this file holds no state of its own.
import { useEffect, useState, type ReactElement } from 'react';
import {
  Outlet,
  RouterProvider,
  createBrowserRouter,
  createMemoryRouter,
  useNavigate,
  type NavigateFunction,
} from 'react-router';
import { LoggerProvider } from '../shared/logging/use-logger';
import type { ClientLogger } from '../shared/logging/types';
import { ApiClientProvider } from '../shared/api/use-api-client';
import type { ApiClient } from '../shared/api/api-client';
import { RuntimeConfigProvider, type RuntimeConfig } from '../shared/config/runtime-config';
import { I18nProvider, type LocaleEnvironment } from '../shared/i18n/i18n';
import { AppServicesProvider, type AppServices } from './app-context';
import { createAppRoutes } from './routes';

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

function RootLayout(props: { readonly target: AppProps['navigateRef'] }): ReactElement {
  const navigate = useNavigate();
  const { target } = props;
  useEffect(() => {
    target.current = navigate;
    return () => {
      target.current = null;
    };
  }, [navigate, target]);
  return <Outlet />;
}

export function App(props: AppProps): ReactElement {
  const { config, services, navigateRef } = props;
  // A data router, created once: features can use `useBlocker`, loaders and the like.
  const [router] = useState(() => {
    const routes = [
      {
        element: <RootLayout target={navigateRef} />,
        children: createAppRoutes({
          fallbackMode: config.fallbackMode,
          onSignOut: () => {
            void services.auth.signOut();
          },
        }),
      },
    ];
    return props.initialEntries
      ? createMemoryRouter(routes, { initialEntries: [...props.initialEntries] })
      : createBrowserRouter(routes);
  });
  return (
    <I18nProvider {...(props.localeEnvironment ? { environment: props.localeEnvironment } : {})}>
      <RuntimeConfigProvider config={config}>
        <LoggerProvider logger={props.logger}>
          <ApiClientProvider client={props.api}>
            <AppServicesProvider services={services}>
              <RouterProvider router={router} />
            </AppServicesProvider>
          </ApiClientProvider>
        </LoggerProvider>
      </RuntimeConfigProvider>
    </I18nProvider>
  );
}
