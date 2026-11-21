// Zones slice (2d-editor tasks 17.11, Requirements 19, 20; scenario-setup-ux step 2). State, events
// and one reducer over `EditorState`. Pure: ids and permissions come from `ReducerEnv`.
//
// What the browser can do today: draw, rename, change the kind of and delete places; link roads to
// outside places; save the set with `zoneSets.create` under one Idempotency-Key per attempt.
// What it cannot do: read a zone set back. `zoneSets.list`, `zoneSets.get` and the zones artifact
// have no registered contract (G-03), so a zone set saved in an earlier visit does not load. The
// slice therefore starts empty and holds only what this session saved. `loadable: false` carries
// that fact so the view can say it.
import type { ContractOf } from '@simtj/contracts';
import type { ApiResult, ClientError } from '../../../shared';
import { newAttempt, type Attempt } from '../session/attempts';
import type { Effect } from '../session/effects';
import type { EditorState } from '../session/editor-state';
import type { ReducerEnv } from '../session/reduce';
import { chooseActiveZoneSet, type ZoneSetPointerRecord } from './active-zone-set';
import {
  EMPTY_ZONE_DRAFT,
  MIN_VERTICES,
  addZone,
  applyVertexOp,
  linkGateway,
  newZoneId,
  removeZone,
  setZoneKind,
  toCreateZoneSetRequest,
  unlinkGateway,
  updateZone,
  zoneDraftEquals,
  type Position,
  type VertexOp,
  type ZoneDraft,
  type ZoneDraftZone,
} from './zone-draft';
import { zoneSetErrorRows, type ZoneErrorRow } from './zone-errors';

export type ZoneSaveState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'inFlight'; readonly attempt: Attempt }
  | { readonly kind: 'failed'; readonly attempt: Attempt; readonly error: ClientError };

export interface ZonesReady {
  readonly kind: 'ready';
  readonly areaId: string;
  readonly networkRevisionId: string;
  /** What the last successful save sent. Equal to the draft when there is nothing unsaved. */
  readonly saved: ZoneDraft;
  readonly draft: ZoneDraft;
  readonly pointers: readonly ZoneSetPointerRecord[];
  readonly userChoice: string | null;
  readonly activeZoneSetRevisionId: string | null;
  readonly selectedZoneId: string | null;
  /** Corners clicked so far while drawing a new place on the map, or null. */
  readonly drawing: readonly Position[] | null;
  readonly save: ZoneSaveState;
  readonly errors: readonly ZoneErrorRow[];
  /** False while no read endpoint for zone sets exists: earlier saved zone sets do not load. */
  readonly loadable: false;
}

export type ZoneState = { readonly kind: 'notLoaded' } | ZonesReady;

export const NOT_LOADED_ZONES: ZoneState = Object.freeze({ kind: 'notLoaded' as const });

export function initialZones(areaId: string, networkRevisionId: string): ZonesReady {
  return {
    kind: 'ready',
    areaId,
    networkRevisionId,
    saved: EMPTY_ZONE_DRAFT,
    draft: EMPTY_ZONE_DRAFT,
    pointers: [],
    userChoice: null,
    activeZoneSetRevisionId: null,
    selectedZoneId: null,
    drawing: null,
    save: { kind: 'idle' },
    errors: [],
    loadable: false,
  };
}

export type ZoneEvent =
  | {
      readonly type: 'zoneAdd';
      readonly name: string;
      readonly kind: ContractOf<'Zone'>['properties']['kind'];
      readonly vertices: ZoneDraftZone['vertices'];
    }
  | { readonly type: 'zoneRename'; readonly zoneId: string; readonly name: string }
  | {
      readonly type: 'zoneKind';
      readonly zoneId: string;
      readonly kind: ContractOf<'Zone'>['properties']['kind'];
    }
  | { readonly type: 'zoneVertex'; readonly zoneId: string; readonly op: VertexOp }
  | { readonly type: 'zoneDelete'; readonly zoneId: string }
  | { readonly type: 'zoneLinkGateway'; readonly zoneId: string; readonly edgeId: string }
  | { readonly type: 'zoneUnlinkGateway'; readonly zoneId: string; readonly edgeId: string }
  | { readonly type: 'zoneSelect'; readonly zoneId: string | null }
  | { readonly type: 'zoneDrawStart' }
  | { readonly type: 'zoneDrawPoint'; readonly at: Position }
  | { readonly type: 'zoneDrawUndo' }
  | { readonly type: 'zoneDrawFinish'; readonly name: string }
  | { readonly type: 'zoneDrawCancel' }
  | { readonly type: 'zoneSave' }
  | { readonly type: 'zoneSaveRetry' };

export const ZONE_EVENT_TYPES: readonly ZoneEvent['type'][] = [
  'zoneAdd',
  'zoneRename',
  'zoneKind',
  'zoneVertex',
  'zoneDelete',
  'zoneLinkGateway',
  'zoneUnlinkGateway',
  'zoneSelect',
  'zoneDrawStart',
  'zoneDrawPoint',
  'zoneDrawUndo',
  'zoneDrawFinish',
  'zoneDrawCancel',
  'zoneSave',
  'zoneSaveRetry',
];

export interface ZoneReduced {
  readonly state: EditorState;
  readonly effects: readonly Effect[];
}

const keep = (state: EditorState): ZoneReduced => ({ state, effects: [] });

export function hasUnsavedZoneChanges(z: ZoneState): boolean {
  return z.kind === 'ready' && !zoneDraftEquals(z.draft, z.saved);
}

/** True while a demand build is in flight: places are read-only until it ends (R7.3). */
export function zonesLockedByBuild(state: EditorState): boolean {
  return state.demand.kind === 'ready' && state.demand.build.kind === 'inFlight';
}

function setZones(state: EditorState, zones: ZonesReady): EditorState {
  return { ...state, zones };
}

function sendSave(state: EditorState, z: ZonesReady, attempt: Attempt): Effect {
  return {
    kind: 'api',
    tag: 'zoneSetCreate',
    endpoint: 'zoneSets.create',
    params: { projectId: state.projectId, areaId: z.areaId },
    body: toCreateZoneSetRequest(z.draft),
    idempotencyKey: attempt.key,
    token: state.loadToken,
    correlationId: state.correlationId,
  };
}

export function reduceZones(state: EditorState, event: ZoneEvent, env: ReducerEnv): ZoneReduced {
  const z = state.zones;
  if (z.kind !== 'ready') return keep(state);
  const a = env.availability;
  // Events are ignored while a zone save is in flight (20.16), and while a demand build is in
  // flight, which reads the saved zone set (scenario-setup-ux R7.3). Selecting a place still works.
  if (z.save.kind === 'inFlight') return keep(state);
  if (zonesLockedByBuild(state) && event.type !== 'zoneSelect') return keep(state);
  const edit = (draft: ZoneDraft, extra: Partial<ZonesReady> = {}): ZoneReduced =>
    keep(
      setZones(state, {
        ...z,
        draft,
        errors: [],
        save: z.save.kind === 'failed' ? { kind: 'idle' } : z.save,
        ...extra,
      }),
    );
  switch (event.type) {
    case 'zoneSelect':
      return keep(setZones(state, { ...z, selectedZoneId: event.zoneId }));
    case 'zoneDrawStart':
      return a['zones.draw'] ? keep(setZones(state, { ...z, drawing: [] })) : keep(state);
    case 'zoneDrawPoint': {
      if (z.drawing === null || !a['zones.draw']) return keep(state);
      const last = z.drawing.at(-1);
      if (last !== undefined && last[0] === event.at[0] && last[1] === event.at[1])
        return keep(state);
      return keep(setZones(state, { ...z, drawing: [...z.drawing, event.at] }));
    }
    case 'zoneDrawUndo':
      if (z.drawing === null) return keep(state);
      return keep(setZones(state, { ...z, drawing: z.drawing.slice(0, -1) }));
    case 'zoneDrawCancel':
      return z.drawing === null ? keep(state) : keep(setZones(state, { ...z, drawing: null }));
    case 'zoneDrawFinish': {
      if (z.drawing === null || !a['zones.draw'] || z.drawing.length < MIN_VERTICES) {
        return keep(state);
      }
      const taken = new Set(z.draft.zones.map((q) => q.zoneId));
      const zoneId = newZoneId(taken, () => env.random());
      const kind = z.draft.zones.some((q) => q.kind === 'INTERNAL') ? 'SURROUNDING' : 'INTERNAL';
      const next = addZone(z.draft, {
        zoneId,
        name: event.name,
        kind,
        vertices: z.drawing,
        gatewayEdgeIds: [],
      });
      if (next === z.draft) return keep(state);
      return edit(next, { selectedZoneId: zoneId, drawing: null });
    }
    case 'zoneAdd': {
      if (!a['zones.draw']) return keep(state);
      const taken = new Set(z.draft.zones.map((q) => q.zoneId));
      const zoneId = newZoneId(taken, () => env.random());
      const next = addZone(z.draft, {
        zoneId,
        name: event.name,
        kind: event.kind,
        vertices: event.vertices,
        gatewayEdgeIds: [],
      });
      if (next === z.draft) return keep(state);
      return edit(next, { selectedZoneId: zoneId });
    }
    case 'zoneRename':
      if (!a['zones.name']) return keep(state);
      return edit(updateZone(z.draft, event.zoneId, (q) => ({ ...q, name: event.name })));
    case 'zoneKind': {
      if (!a['zones.kind']) return keep(state);
      return edit(updateZone(z.draft, event.zoneId, (q) => setZoneKind(q, event.kind).zone));
    }
    case 'zoneVertex': {
      if (!a['zones.editVertices']) return keep(state);
      const zone = z.draft.zones.find((q) => q.zoneId === event.zoneId);
      if (zone === undefined) return keep(state);
      const result = applyVertexOp(zone, event.op);
      if (!result.ok) return keep(state);
      return edit(updateZone(z.draft, event.zoneId, () => result.zone));
    }
    case 'zoneDelete':
      if (!a['zones.delete']) return keep(state);
      return edit(removeZone(z.draft, event.zoneId), {
        selectedZoneId: z.selectedZoneId === event.zoneId ? null : z.selectedZoneId,
      });
    case 'zoneLinkGateway':
      if (!a['zones.linkGateway']) return keep(state);
      return edit(updateZone(z.draft, event.zoneId, (q) => linkGateway(q, event.edgeId)));
    case 'zoneUnlinkGateway':
      if (!a['zones.unlinkGateway']) return keep(state);
      return edit(updateZone(z.draft, event.zoneId, (q) => unlinkGateway(q, event.edgeId)));
    case 'zoneSave': {
      if (!a['zones.save'] || z.draft.zones.length === 0 || zoneDraftEquals(z.draft, z.saved)) {
        return keep(state);
      }
      const attempt = newAttempt('zoneSet', () => env.newAttemptKey());
      return {
        state: setZones(state, { ...z, save: { kind: 'inFlight', attempt }, errors: [] }),
        effects: [
          sendSave(state, z, attempt),
          {
            kind: 'log',
            entry: { event: 'editor.zones.save.started', projectId: state.projectId },
          },
        ],
      };
    }
    case 'zoneSaveRetry': {
      if (!a['zones.save'] || z.save.kind !== 'failed' || !z.save.error.envelope.retryable) {
        return keep(state);
      }
      return {
        state: setZones(state, { ...z, save: { kind: 'inFlight', attempt: z.save.attempt } }),
        effects: [sendSave(state, z, z.save.attempt)],
      };
    }
  }
}

/** The `zoneSets.create` result. Late or foreign results are ignored. */
export function reduceZonesApi(state: EditorState, result: ApiResult<unknown>): ZoneReduced {
  const z = state.zones;
  if (z.kind !== 'ready' || z.save.kind !== 'inFlight') return keep(state);
  if (!result.ok) {
    const envelope = result.error.envelope as {
      code: string;
      fieldErrors?: ReadonlyArray<{ path: string; code: string }>;
    };
    const rows = zoneSetErrorRows(envelope.fieldErrors ?? [], z.draft);
    return {
      state: setZones(state, {
        ...z,
        save: { kind: 'failed', attempt: z.save.attempt, error: result.error },
        errors: rows,
      }),
      effects: [
        {
          kind: 'log',
          entry: {
            level: 'warn',
            event: 'editor.zones.save.failed',
            projectId: state.projectId,
            correlationId: result.error.envelope.correlationId,
            failureCategory: envelope.code,
            ...(rows.length === 0 ? {} : { issueCodes: rows.map((r) => r.code) }),
          },
        },
      ],
    };
  }
  const pointer = result.data as ZoneSetPointerRecord;
  const pointers = [...z.pointers, pointer];
  const saved: ZoneDraft = { ...z.draft, parentZoneSetRevisionId: pointer.zoneSetRevisionId };
  return {
    state: setZones(state, {
      ...z,
      pointers,
      saved,
      draft: saved,
      // A save always makes its own revision the Active_Zone_Set (20.14).
      userChoice: null,
      activeZoneSetRevisionId: chooseActiveZoneSet({
        userChoice: null,
        versionDemandZoneSet: null,
        readyPointers: pointers,
      }),
      save: { kind: 'idle' },
      errors: [],
    }),
    effects: [
      // Announced here only: the Setup_Panel does not repeat "Places: done" (SESSION_ANNOUNCED).
      { kind: 'announce', key: 'editor.setup.zones.saved' },
      {
        kind: 'log',
        entry: {
          event: 'editor.zones.saved',
          projectId: state.projectId,
          areaId: z.areaId,
          zoneSetRevisionId: pointer.zoneSetRevisionId,
        },
      },
    ],
  };
}
