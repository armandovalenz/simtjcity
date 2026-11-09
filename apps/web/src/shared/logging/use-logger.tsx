// The logger hook for Feature_Modules; `src/app/` provides the Client_Logger at bootstrap.
import { createContext, useContext, type ReactElement, type ReactNode } from 'react';
import type { ClientLogger } from './types';

const LoggerContext = createContext<ClientLogger | null>(null);

export function LoggerProvider(props: {
  readonly logger: ClientLogger;
  readonly children?: ReactNode;
}): ReactElement {
  return <LoggerContext.Provider value={props.logger}>{props.children}</LoggerContext.Provider>;
}

export function useLogger(): ClientLogger {
  const logger = useContext(LoggerContext);
  if (logger === null) throw new Error('useLogger must be used inside LoggerProvider');
  return logger;
}
