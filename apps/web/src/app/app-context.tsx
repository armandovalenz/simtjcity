// The app-level handles that pages in `src/app/` need and Feature_Modules never get: the Auth_Module,
// the SessionWriter and the BusAdmin. `bootstrap.ts` creates them and provides them here.
import { createContext, useContext, type ReactElement, type ReactNode } from 'react';
import type { BusAdmin } from '../shared/events/event-bus';
import type { RealtimeHost } from '../shared/realtime-host/realtime-host';
import type { SessionWriter } from '../shared/session/session-store';
import type { TourStorage } from '../shared/tour/tour-storage';
import type { AuthModule } from './auth/auth-module';

export interface AppServices {
  readonly auth: Pick<AuthModule, 'signIn' | 'signInWithPassword' | 'completeCallback' | 'signOut'>;
  readonly session: SessionWriter;
  readonly bus: Pick<BusAdmin, 'setProjectActive'>;
  /** Absent in screen tests that do not exercise live runs (Requirement 20). */
  readonly realtimeHost?: RealtimeHost;
  /** Where the guided tour keeps its "seen" flag. Absent in screen tests and test builds, so the
   *  tour never auto-starts there; "Take the tour" in the Account_Menu still opens it. */
  readonly tourStorage?: TourStorage;
}

const AppContext = createContext<AppServices | null>(null);

export function AppServicesProvider(props: {
  readonly services: AppServices;
  readonly children?: ReactNode;
}): ReactElement {
  return <AppContext.Provider value={props.services}>{props.children}</AppContext.Provider>;
}

export function useAppServices(): AppServices {
  const services = useContext(AppContext);
  if (services === null) throw new Error('useAppServices must be used inside AppServicesProvider');
  return services;
}

/** For shared chrome that must also render without the provider (for example in layout tests). */
export function useOptionalAppServices(): AppServices | null {
  return useContext(AppContext);
}
