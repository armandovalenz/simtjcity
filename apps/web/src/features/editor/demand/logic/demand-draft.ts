// Demand_Draft (2d-editor design "Demand", Requirements 21.2, 22.21). Pure. The draft holds the
// five request fields except the zone set revision, which the session takes from its
// Active_Zone_Set at build time. `toCreateDemandBuildRequest` returns exactly those five fields.
import type {
  CreateDemandBuildRequest,
  DemandOdInputs,
  OdCell,
  TimeProfile,
  TrafficInput,
} from '@simtj/contracts';
import { DEFAULT_TIME_PROFILE } from './time-profile';
import type { ZoneFacts } from './validate-demand-draft';

export interface SessionDemandDraft {
  readonly trafficInputs: readonly TrafficInput[];
  readonly odMatrix: readonly OdCell[];
  readonly timeProfile: TimeProfile;
  readonly seed: number;
}

/** The first draft (21.2): a stored revision's inputs when they match, else the defaults. */
export function initialDemandDraft(input: {
  readonly odInputs: DemandOdInputs | null;
  readonly seed: number;
}): SessionDemandDraft {
  if (input.odInputs === null) {
    return {
      trafficInputs: [],
      odMatrix: [],
      timeProfile: DEFAULT_TIME_PROFILE,
      seed: input.seed,
    };
  }
  return {
    trafficInputs: input.odInputs.trafficInputs,
    odMatrix: input.odInputs.odMatrix,
    timeProfile: input.odInputs.timeProfile,
    seed: input.seed,
  };
}

/** Exactly the five request fields, in the draft's row order (22.21). */
export function toCreateDemandBuildRequest(
  draft: SessionDemandDraft,
  zoneSetRevisionId: string,
): CreateDemandBuildRequest {
  return {
    zoneSetRevisionId,
    trafficInputs: draft.trafficInputs.map((i) => ({ ...i })),
    odMatrix: draft.odMatrix.map((c) => ({ ...c })),
    timeProfile: {
      timeWindow: { ...draft.timeProfile.timeWindow },
      sliceSeconds: draft.timeProfile.sliceSeconds,
      sliceShares: [...draft.timeProfile.sliceShares],
    },
    seed: draft.seed,
  };
}

/**
 * Drops what no longer refers to a place or a gateway (a deleted place, an unlinked road), so the
 * user never has to fix something they cannot see. Pure and read-time: the stored draft is not
 * touched until the user edits it.
 */
export function pruneDraft(
  draft: SessionDemandDraft,
  zones: readonly ZoneFacts[],
): SessionDemandDraft {
  const byId = new Map(zones.map((z) => [z.zoneId, z]));
  const inputs = draft.trafficInputs.filter((i) => {
    const z = byId.get(i.zoneId);
    return z !== undefined && z.kind === 'SURROUNDING' && z.gatewayEdgeIds.includes(i.edgeId);
  });
  const cells = draft.odMatrix.filter(
    (c) => byId.has(c.originZoneId) && byId.has(c.destinationZoneId),
  );
  if (inputs.length === draft.trafficInputs.length && cells.length === draft.odMatrix.length) {
    return draft;
  }
  return { ...draft, trafficInputs: inputs, odMatrix: cells };
}

/** A stable text of what a build was made from, to notice that it went stale. */
export function draftFingerprint(draft: SessionDemandDraft, zoneSetRevisionId: string): string {
  return JSON.stringify(toCreateDemandBuildRequest(draft, zoneSetRevisionId));
}
