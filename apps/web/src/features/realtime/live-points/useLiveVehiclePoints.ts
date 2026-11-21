// `useLiveVehiclePoints(projectId, runId)`: latest position per vehicle for the run, from the
// realtime feature's existing MQTT connection (it reads the `realtime.runState` bus value; it opens
// no connection of its own). Plain GeoJSON, no editor imports. The controller must be running
// (RunStatusPanel / shell start it); without it the result is empty and `isLive` is false.
import { useMemo, useRef } from 'react';
import { useBusState } from '../../../shared';
import {
  emptyLivePoints,
  foldLivePoints,
  type LivePointsState,
  type LiveVehiclePoints,
} from './live-points';

export function useLiveVehiclePoints(projectId: string, runId: string): LiveVehiclePoints {
  const snapshot = useBusState('realtime.runState');
  const ref = useRef<{ key: string; state: LivePointsState } | null>(null);
  const key = `${projectId}/${runId}`;
  if (ref.current === null || ref.current.key !== key) {
    ref.current = { key, state: emptyLivePoints(runId) };
  }
  const next = foldLivePoints(ref.current.state, snapshot);
  ref.current.state = next;
  return useMemo(() => next.value, [next.value]);
}
