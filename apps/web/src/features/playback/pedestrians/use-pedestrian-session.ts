// Pedestrian session state (Requirements 18.10 to 18.12, 18.16, 18.20). Default off for every Role, in
// memory only: no storage API is touched. The plan is built once per run and roads artifact from the
// roads collection the highlight layer already fetches (no extra request).
import { useCallback, useMemo, useState } from 'react';
import { planPedestrians, type PedestrianPlan } from '@simtj/playback';
import type { RoadsIndex } from '../session/roads';

export interface PedestrianSession {
  /** The user's choice; the layer mounts only while this is on and the view allows it. */
  on: boolean;
  plan: PedestrianPlan | null;
  /** The toggle is enabled: the roads are loaded and at least one figure fits (18.11). */
  available: boolean;
  setOn: (on: boolean) => void;
  /** The fallback turned the layer off; only the user can turn it on again (18.20). */
  autoOff: () => void;
  /** True after the fallback turned the layer off, until the user toggles again. */
  autoOffShown: boolean;
}

export function usePedestrianSession(
  runId: string | null,
  roads: RoadsIndex | null,
): PedestrianSession {
  const [on, setOnState] = useState(false);
  const [autoOffShown, setAutoOffShown] = useState(false);
  const plan = useMemo<PedestrianPlan | null>(() => {
    if (runId === null || roads === null) return null;
    const edges = roads.features.flatMap((f) =>
      f.kind === 'edge' && f.geometry.type === 'LineString'
        ? [{ id: f.id, coords: f.geometry.coordinates }]
        : [],
    );
    return planPedestrians({ runId, edges });
  }, [runId, roads]);
  const available = plan !== null && plan.count > 0;
  const setOn = useCallback((next: boolean) => {
    setOnState(next);
    setAutoOffShown(false);
  }, []);
  const autoOff = useCallback(() => {
    setOnState(false);
    setAutoOffShown(true);
  }, []);
  return { on: on && available, plan, available, setOn, autoOff, autoOffShown };
}
