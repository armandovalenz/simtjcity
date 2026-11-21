// Pure builder of the `SetupModel` from the editor session (scenario-setup-ux design "Setup
// model"). No React, no network. Road names arrive as a function so this file needs no catalog.
import type { MessageKey } from '../../../../shared';
import type { BuildState } from '../../demand/demand-state';
import { buildBlock, demandIssues, effectiveDraft } from '../../demand/demand-state';
import { windowHours } from '../../demand/logic/time-profile';
import type { EditorState } from '../../session/editor-state';
import { hasUnsavedZoneChanges } from '../../zones/zone-state';
import { isKnownZoneErrorCode } from '../../zones/zone-errors';
import type { BuildVM, DemandRevisionVM, SetupModel, ZonesInfoVM } from './setup-model';
import { NO_ZONES_INFO, UNAVAILABLE_MODEL } from './setup-model';
import type { DemandDraft, PlaceVM } from './types';

export interface ModelEnv {
  /** A road segment in words: street name, "near {street}" or "unnamed". */
  readonly nameOf: (edgeId: string) => string;
}

export function zoneErrorKey(code: string): MessageKey {
  return isKnownZoneErrorCode(code)
    ? (`editor.setup.zoneError.${code}` as MessageKey)
    : 'editor.setup.zoneError.generic';
}

/** The places the user sees: the zones of the working draft with the mark on each gateway. */
export function placesOf(state: EditorState, env: ModelEnv): readonly PlaceVM[] {
  if (state.zones.kind !== 'ready') return [];
  const draft = effectiveDraft(state);
  const inputs = draft?.trafficInputs ?? [];
  return state.zones.draft.zones.map((z) => ({
    zoneId: z.zoneId,
    name: z.name,
    kind: z.kind,
    vertices: z.vertices,
    gateways:
      z.kind === 'SURROUNDING'
        ? z.gatewayEdgeIds.map((edgeId) => ({
            edgeId,
            zoneId: z.zoneId,
            roadName: env.nameOf(edgeId),
            direction: inputs.find((i) => i.edgeId === edgeId)?.direction ?? null,
          }))
        : [],
  }));
}

function buildVm(build: BuildState): BuildVM {
  switch (build.kind) {
    case 'idle':
      return { kind: 'none' };
    case 'inFlight':
      return { kind: 'inFlight', status: build.status, readError: build.readError };
    case 'failed':
      return {
        kind: 'failed',
        error: build.error,
        retryable:
          (build.attempt !== null || build.resume !== null) && build.error.envelope.retryable,
      };
    case 'succeeded':
      return {
        kind: 'succeeded',
        demandRevisionId: build.revision.demandRevisionId,
        routedTrips: null,
        unroutableTrips: null,
        requestedTrips: build.revision.requestedTrips,
      };
  }
}

function zonesInfo(state: EditorState, env: ModelEnv): ZonesInfoVM {
  const z = state.zones;
  if (z.kind !== 'ready') return NO_ZONES_INFO;
  const sel = state.selection;
  return {
    unsaved: hasUnsavedZoneChanges(z),
    saving: z.save.kind === 'inFlight',
    saveError: z.save.kind === 'failed' ? z.save.error : null,
    generalErrors: z.errors
      .filter((r) => r.zoneId === null)
      .map((r) => ({ key: zoneErrorKey(r.code), params: {} })),
    loadable: z.loadable,
    selectedZoneId: z.selectedZoneId,
    drawing: z.drawing === null ? null : z.drawing.length,
    selectedRoad: sel?.kind === 'edge' ? { edgeId: sel.id, name: env.nameOf(sel.id) } : null,
  };
}

export function buildSetupModel(state: EditorState, env: ModelEnv): SetupModel {
  const z = state.zones;
  const d = state.demand;
  if (z.kind !== 'ready' || d.kind !== 'ready') return UNAVAILABLE_MODEL;
  const draft = effectiveDraft(state);
  if (draft === null) return UNAVAILABLE_MODEL;
  const zoneErrors: Record<string, { key: MessageKey; params: Record<string, string> }> = {};
  for (const row of z.errors) {
    if (row.zoneId !== null && zoneErrors[row.zoneId] === undefined) {
      zoneErrors[row.zoneId] = { key: zoneErrorKey(row.code), params: {} };
    }
  }
  const revisions: DemandRevisionVM[] = d.revisions.map((r) => ({
    demandRevisionId: r.demandRevisionId,
    builtOn: r.createdAt.slice(0, 10),
    trips: r.requestedTrips,
    note: '',
  }));
  const modelDraft: DemandDraft = {
    trafficInputs: draft.trafficInputs,
    odMatrix: draft.odMatrix,
    timeProfile: draft.timeProfile,
    seed: draft.seed,
  };
  return {
    available: true,
    zoneSetRevisionId: z.activeZoneSetRevisionId,
    places: placesOf(state, env),
    draft: modelDraft,
    edited: d.edited,
    hours: windowHours(draft.timeProfile),
    maxTrips: null,
    zoneErrors,
    zones: zonesInfo(state, env),
    timeProfile: draft.timeProfile,
    issues: demandIssues(state).map((i) => ({ code: i.code, path: i.path })),
    buildBlock: buildBlock(state),
    build: buildVm(d.build),
    demandRevisions: revisions,
    selectedDemandRevisionId: d.selectedRevisionId,
    scenarioName: d.scenarioName,
    creating: false,
  };
}
