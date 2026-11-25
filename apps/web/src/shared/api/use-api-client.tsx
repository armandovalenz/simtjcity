// The Api_Client hook for Feature_Modules; `src/app/` provides the one client at bootstrap.
import { createContext, useContext, type ReactElement, type ReactNode } from 'react';
import type { ApiClient } from './api-client';

const ApiClientContext = createContext<ApiClient | null>(null);

export function ApiClientProvider(props: {
  readonly client: ApiClient;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <ApiClientContext.Provider value={props.client}>{props.children}</ApiClientContext.Provider>
  );
}

export function useApiClient(): ApiClient {
  const client = useContext(ApiClientContext);
  if (client === null) throw new Error('useApiClient must be used inside ApiClientProvider');
  return client;
}

/** The client, or `null` outside the provider; for shared chrome that must also render without one. */
export function useOptionalApiClient(): ApiClient | null {
  return useContext(ApiClientContext);
}
