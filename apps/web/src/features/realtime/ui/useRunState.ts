// `useRunState(runId)` (design "Run_Status_Panel"): the `realtime.runState` bus value, but only
// when it belongs to the route's run. Anything else is "no snapshot".
import { useBusState } from '../../../shared';
import type { RunStateSnapshot } from '../../../shared/events/run-state-snapshot';

export function useRunState(runId: string): RunStateSnapshot | null {
  const snapshot = useBusState('realtime.runState');
  return snapshot !== null && snapshot.runId === runId ? snapshot : null;
}
