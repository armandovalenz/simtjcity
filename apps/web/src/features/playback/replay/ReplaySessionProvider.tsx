// ReplaySessionProvider (task 29.1): creates the Replay_Session once per `runId` and shares it with
// the 3D view and the Replay 2D parts by context. A different `runId` remounts everything below, so
// the loader, clock (Repeat off, 18.10) and view state of the previous run are disposed.
import { createContext, useContext, useMemo, type ReactElement, type ReactNode } from 'react';
import type { Role } from '@simtj/contracts';
import { useCurrentRole } from '../../../shared';
import { createProductionDeps, type PlaybackDeps } from '../deps';
import {
  useReplaySessionController,
  type ReplaySession,
  type ReplaySessionView,
} from './replay-session';

const SessionContext = createContext<ReplaySession | null>(null);

export interface ReplaySessionProviderProps {
  projectId: string;
  runId: string | null;
  children: ReactNode;
  /** Test and routed-view overrides; the shell passes neither. */
  role?: Role | null;
  deps?: PlaybackDeps;
}

export function ReplaySessionProvider(p: ReplaySessionProviderProps): ReactElement {
  // `key` makes a new run a new session (18.10).
  return p.role === undefined ? (
    <ShellRoleSession key={p.runId ?? 'none'} {...p} />
  ) : (
    <SessionBody key={p.runId ?? 'none'} {...p} role={p.role} />
  );
}

/** The role comes from the shell only when the caller supplies none (13.1). */
function ShellRoleSession(p: ReplaySessionProviderProps): ReactElement {
  const role = useCurrentRole();
  return <SessionBody {...p} role={role} />;
}

function SessionBody({
  projectId,
  runId,
  role,
  deps,
  children,
}: ReplaySessionProviderProps & { role: Role | null }): ReactElement {
  const productionDeps = useMemo(
    () => (deps === undefined ? createProductionDeps() : deps),
    [deps],
  );
  const session = useReplaySessionController({
    projectId,
    runId,
    role,
    deps: productionDeps,
  });
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

/** The full session, for the feature's own views. */
export function useReplaySessionInternal(): ReplaySession {
  const value = useContext(SessionContext);
  if (value === null) throw new Error('useReplaySession must be used inside ReplaySessionProvider');
  return value;
}

/** Coarse state for the shell: status, view model, run identifiers, replayable, error reference. */
export function useReplaySession(): ReplaySessionView {
  return useReplaySessionInternal().view;
}
