// `useSetupModel`: the Setup_Panel's read of the session and its actions (scenario-setup-ux design
// "Setup model"). Every action is one session event; nothing here sends a request. Road names are
// resolved here because they need the catalog and the loaded network.
import { useMemo } from 'react';
import { useT } from '../../../../shared';
import type { EntranceChoice } from '../entrances/choice';
import { squareAround } from '../../zones/zone-draft';
import type { EditorState } from '../../session/editor-state';
import { useDispatch, useEditorState, useGetState } from '../../session/store';
import { buildSetupModel } from './build-model';
import { useSetupNav } from '../setup-nav';
import type { SetupActions, SetupModel } from './setup-model';
import { roadName, type NamedStreet } from '../plain-terms/road-name';
import type { LonLat } from '@simtj/geospatial';

interface Streets {
  readonly named: readonly NamedStreet[];
  readonly midpoint: (edgeId: string) => LonLat | null;
  readonly endpoints: (edgeId: string) => { start: LonLat; end: LonLat } | null;
}

function streetsOf(area: NonNullable<EditorState['area']>): Streets {
  const geometry = new Map<string, readonly LonLat[]>();
  const named: NamedStreet[] = [];
  for (const f of area.roads.features) {
    if (f.properties.kind !== 'edge') continue;
    const coords = f.geometry.coordinates as readonly LonLat[];
    geometry.set(f.id, coords);
    const name = area.context.edges.get(f.id)?.name;
    if (name !== null && name !== undefined && name.trim() !== '') {
      named.push({ name, coordinates: coords });
    }
  }
  const at = (edgeId: string): readonly LonLat[] | null => geometry.get(edgeId) ?? null;
  return {
    named,
    midpoint: (edgeId) => {
      const c = at(edgeId);
      return c === null || c.length === 0 ? null : (c[Math.floor(c.length / 2)] as LonLat);
    },
    endpoints: (edgeId) => {
      const c = at(edgeId);
      if (c === null || c.length < 2) return null;
      return { start: c[0] as LonLat, end: c[c.length - 1] as LonLat };
    },
  };
}

const sq = (n: number): number => n * n;

/** Which way the road points relative to the middle of the study area. */
function pointsTowardArea(
  ends: { start: LonLat; end: LonLat },
  bbox: readonly [number, number, number, number],
): boolean {
  const cx = (bbox[0] + bbox[2]) / 2;
  const cy = (bbox[1] + bbox[3]) / 2;
  const d = (p: LonLat): number => sq(p[0] - cx) + sq(p[1] - cy);
  return d(ends.end) < d(ends.start);
}

export function useSetupModel(): { model: SetupModel; actions: SetupActions } {
  const t = useT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const getState = useGetState();
  // The Setup_Panel's own step navigation, so "Go to {step}" inside a step works (R7.5).
  const goTo = useSetupNav();
  const area = state.area;
  const streets = useMemo(() => (area === null ? null : streetsOf(area)), [area]);
  const bbox = area?.area.bboxWgs84;

  const model = useMemo(
    () =>
      buildSetupModel(state, {
        nameOf: (edgeId) => {
          if (area === null || streets === null) return t('editor.setup.road.unnamed');
          const info = area.context.edges.get(edgeId);
          const mid = streets.midpoint(edgeId);
          const base = (() => {
            const r =
              mid === null
                ? ({ kind: 'unnamed' } as const)
                : roadName(info?.name ?? undefined, mid, streets.named);
            if (r.kind === 'named') return r.name;
            if (r.kind === 'near') return t('editor.setup.road.near', { street: r.street });
            return t('editor.setup.road.unnamed');
          })();
          const ends = streets.endpoints(edgeId);
          if (ends === null || bbox === undefined) return base;
          return t(
            pointsTowardArea(ends, bbox) ? 'editor.setup.road.toward' : 'editor.setup.road.away',
            { road: base },
          );
        },
      }),
    [state, area, streets, bbox, t],
  );

  const actions = useMemo<SetupActions>(() => {
    const current = (): EditorState => getState();
    const zonesReady = (): boolean => current().zones.kind === 'ready';
    const addAtCenter = (): void => {
      const s = current();
      const box = s.area?.area.bboxWgs84;
      if (box === undefined || s.zones.kind !== 'ready') return;
      const [west, south, east, north] = box;
      const hasInside = s.zones.draft.zones.some((z) => z.kind === 'INTERNAL');
      const n = String(s.zones.draft.zones.length + 1);
      const half = Math.min(east - west, north - south) * 0.2;
      const center: readonly [number, number] = hasInside
        ? [east + half * 2, (south + north) / 2]
        : [(west + east) / 2, (south + north) / 2];
      dispatch({
        type: 'zoneAdd',
        name: t('editor.setup.places.newName', { n }),
        kind: hasInside ? 'SURROUNDING' : 'INTERNAL',
        vertices: squareAround(center, half),
      });
    };
    const selectedEdge = (): string | null => {
      const sel = current().selection;
      return sel?.kind === 'edge' ? sel.id : null;
    };
    return {
      ...(zonesReady()
        ? {
            addPlace: addAtCenter,
            drawPlace: () => {
              dispatch({ type: 'zoneDrawStart' });
            },
            finishDrawing: () => {
              dispatch({
                type: 'zoneDrawFinish',
                name: t('editor.setup.places.newName', {
                  n: String(
                    (() => {
                      const z = current().zones;
                      return z.kind === 'ready' ? z.draft.zones.length + 1 : 1;
                    })(),
                  ),
                }),
              });
            },
            undoDrawing: () => {
              dispatch({ type: 'zoneDrawUndo' });
            },
            cancelDrawing: () => {
              dispatch({ type: 'zoneDrawCancel' });
            },
          }
        : {}),
      selectPlace: (zoneId) => {
        dispatch({ type: 'zoneSelect', zoneId });
      },
      renamePlace: (zoneId, name) => {
        dispatch({ type: 'zoneRename', zoneId, name });
      },
      setPlaceKind: (zoneId, kind) => {
        dispatch({ type: 'zoneKind', zoneId, kind });
      },
      deletePlace: (zoneId) => {
        dispatch({ type: 'zoneDelete', zoneId });
      },
      editCorner: (zoneId, action) => {
        const zone = current().zones;
        const found =
          zone.kind === 'ready' ? zone.draft.zones.find((z) => z.zoneId === zoneId) : undefined;
        if (found === undefined) return;
        switch (action.kind) {
          case 'move':
            dispatch({
              type: 'zoneVertex',
              zoneId,
              op: { kind: 'move', index: action.index, to: action.to },
            });
            return;
          case 'add': {
            const a = found.vertices[action.after];
            const b = found.vertices[(action.after + 1) % found.vertices.length];
            if (a === undefined || b === undefined) return;
            dispatch({
              type: 'zoneVertex',
              zoneId,
              op: {
                kind: 'add',
                after: action.after,
                at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
              },
            });
            return;
          }
          default:
            dispatch({ type: 'zoneVertex', zoneId, op: action });
        }
      },
      linkSelectedRoad: (zoneId) => {
        const edgeId = selectedEdge();
        if (edgeId === null) return;
        dispatch({ type: 'zoneLinkGateway', zoneId, edgeId });
        // A two-way road has a twin edge for the other direction; cars use whichever points the way
        // the user chose, so both are linked and marked separately in "Entrances and exits".
        const twin = current().area?.context.edges.get(edgeId)?.twinEdgeId ?? null;
        if (twin !== null) dispatch({ type: 'zoneLinkGateway', zoneId, edgeId: twin });
      },
      unlinkRoad: (zoneId, edgeId) => {
        dispatch({ type: 'zoneUnlinkGateway', zoneId, edgeId });
      },
      savePlaces: () => {
        dispatch({ type: 'zoneSave' });
      },
      retrySavePlaces: () => {
        dispatch({ type: 'zoneSaveRetry' });
      },
      chooseEntrance: (edgeId, zoneId, choice) => {
        const flags = flagsOf(choice as EntranceChoice);
        dispatch({ type: 'demandTrafficInput', edgeId, zoneId, ...flags });
      },
      selectRoad: (edgeId) => {
        const info = current().area?.context.edges.get(edgeId);
        dispatch({
          type: 'select',
          selection: { kind: 'edge', id: info?.canonicalEdgeId ?? edgeId },
        });
        dispatch({ type: 'showOnMap', ids: [edgeId] });
      },
      changeDraft: (next, edited) => {
        dispatch({ type: 'demandCells', odMatrix: next.odMatrix, edited });
      },
      changeTimeProfile: (timeProfile) => {
        dispatch({ type: 'demandTimeProfile', timeProfile });
      },
      changeSeed: (seed) => {
        dispatch({ type: 'demandSeed', seed });
      },
      selectDesireLine: (fromZoneId, toZoneId) => {
        dispatch({
          type: 'select',
          selection: { kind: 'desireLine', id: `${fromZoneId}>${toZoneId}` },
        });
      },
      build: () => {
        dispatch({ type: 'demandBuild' });
      },
      retryBuild: () => {
        dispatch({ type: 'demandBuildRetry' });
      },
      setScenarioName: (name) => {
        dispatch({ type: 'demandScenarioName', name });
      },
      chooseDemandRevision: (demandRevisionId) => {
        dispatch({ type: 'demandRevisionChosen', demandRevisionId });
      },
      ...(goTo === null
        ? {}
        : {
            goToStep: (step: 'places' | 'entrances' | 'trips') => {
              goTo(step, null);
            },
          }),
      // `create` stays undefined: `scenarios.create` has no registered response contract (G-03).
    };
  }, [dispatch, getState, t, model.available, goTo]);

  return { model, actions };
}

function flagsOf(choice: EntranceChoice): { source: boolean; sink: boolean } {
  return {
    source: choice === 'enter' || choice === 'both',
    sink: choice === 'leave' || choice === 'both',
  };
}
