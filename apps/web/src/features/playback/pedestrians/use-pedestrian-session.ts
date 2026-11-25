// Pedestrian session state (Requirements 23.10 to 23.12, 23.16, 23.20, 23.28). On by default for every
// Role (while available), in memory only: no storage API is touched. The fallback plan is built once per run and roads
// artifact from the roads collection the highlight layer already fetches (no extra request). The
// sidewalks artifact is requested only after the user turns the toggle on, once per network revision;
// the plan is held back while that request runs so the figures never change under the viewer.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { planPedestrians, type PedestrianPlan, type PedestrianSidewalk } from '@simtj/playback';
import type { ApiClient } from '../../../shared/api/api-client';
import type { RoadsIndex } from '../session/roads';
import { loadSidewalks, type SidewalksOutcome } from '../session/sidewalks';
/** What the session needs to request the sidewalks artifact. Absent: no request, fallback only. */
export interface SidewalksSource {
  api: ApiClient;
  fetchFn: typeof fetch;
  correlationId: string;
  projectId: string;
  networkRevisionId: string;
  /** Called once per failed or absent load, for the sanitized log (23.17). */
  onUnavailable: (outcome: Exclude<SidewalksOutcome, { kind: 'ready' }>) => void;
}
/** Which disclosure the view shows beside the Pedestrian_Label (23.28, 23.29). */
export type PedestrianNote = 'approximate' | 'noSidewalks' | 'sidewalksFailed' | null;
export interface PedestrianSession {
  /** The user's choice; the layer mounts only while this is on and the view allows it. */
  on: boolean;
  /** Null while the sidewalks request runs, so nothing is drawn until the plan is final. */
  plan: PedestrianPlan | null;
  /** The toggle is enabled: the roads are loaded and at least one figure fits (23.11). */
  available: boolean;
  setOn: (on: boolean) => void;
  /** The fallback turned the layer off; only the user can turn it on again (23.20). */
  autoOff: () => void;
  /** True after the fallback turned the layer off, until the user toggles again. */
  autoOffShown: boolean;
  note: PedestrianNote;
}
type Load =
  | { key: string; status: 'loading' }
  | { key: string; status: 'ready'; lines: readonly PedestrianSidewalk[] }
  | { key: string; status: 'absent' | 'failed' };
export function usePedestrianSession(
  runId: string | null,
  roads: RoadsIndex | null,
  sidewalks?: SidewalksSource,
): PedestrianSession {
  const [on, setOnState] = useState(true);
  const [autoOffShown, setAutoOffShown] = useState(false);
  const [load, setLoad] = useState<Load | null>(null);
  const edges = useMemo(
    () =>
      roads === null
        ? null
        : roads.features.flatMap((f) =>
            f.kind === 'edge' && f.geometry.type === 'LineString'
              ? [{ id: f.id, coords: f.geometry.coordinates }]
              : [],
          ),
    [roads],
  );
  // The A-34 plan: also the answer to "is any figure possible" before the sidewalks are known.
  const fallbackPlan = useMemo<PedestrianPlan | null>(
    () => (runId === null || edges === null ? null : planPedestrians({ runId, edges })),
    [runId, edges],
  );
  const key =
    sidewalks === undefined ? null : `${sidewalks.projectId}/${sidewalks.networkRevisionId}`;
  const areaId = roads?.areaId;
  const latest = useRef(sidewalks);
  latest.current = sidewalks;
  const wantLoad = on && key !== null && roads !== null && areaId !== undefined;
  // The key whose request is running or done. A ref, so the state change of a request that starts
  // does not cancel it.
  const started = useRef<string | null>(null);
  useEffect(() => {
    const source = latest.current;
    // `wantLoad` implies the roads, the area and the key are present.
    if (!wantLoad || source === undefined || started.current === key) return undefined;
    started.current = key;
    let finished = false;
    const controller = new AbortController();
    setLoad({ key, status: 'loading' });
    void loadSidewalks(
      source.api,
      source.fetchFn,
      {
        projectId: source.projectId,
        areaId,
        networkRevisionId: source.networkRevisionId,
        correlationId: source.correlationId,
      },
      roads,
      controller.signal,
    ).then((outcome) => {
      if (controller.signal.aborted) return;
      finished = true;
      if (outcome.kind === 'ready') {
        setLoad({ key, status: 'ready', lines: outcome.lines });
      } else {
        setLoad({ key, status: outcome.kind });
        latest.current?.onUnavailable(outcome);
      }
    });
    return () => {
      controller.abort();
      // An interrupted request is started again by the next run of the effect.
      if (!finished) started.current = null;
    };
  }, [wantLoad, key, roads, areaId]);
  const current = load !== null && load.key === key ? load : null;
  const sidewalkPlan = useMemo<PedestrianPlan | null>(
    () =>
      current?.status === 'ready' && runId !== null && edges !== null
        ? planPedestrians({ runId, edges, sidewalks: current.lines })
        : null,
    [current, runId, edges],
  );
  const loading = current?.status === 'loading' || (wantLoad && current === null);
  const plan = loading ? null : (sidewalkPlan ?? fallbackPlan);
  // Availability follows the fallback plan until the sidewalks decide otherwise.
  const decided = sidewalkPlan ?? fallbackPlan;
  const available = decided !== null && decided.count > 0;
  let note: PedestrianNote = null;
  if (plan !== null && on) {
    if (current?.status === 'failed') note = 'sidewalksFailed';
    else if (current?.status === 'absent' || plan.basis === 'CENTERLINE_FALLBACK') {
      note = sidewalks === undefined ? null : 'noSidewalks';
    } else if (plan.approximate) note = 'approximate';
  }
  const setOn = useCallback((next: boolean) => {
    setOnState(next);
    setAutoOffShown(false);
  }, []);
  const autoOff = useCallback(() => {
    setOnState(false);
    setAutoOffShown(true);
  }, []);
  return { on: on && available, plan, available, setOn, autoOff, autoOffShown, note };
}
