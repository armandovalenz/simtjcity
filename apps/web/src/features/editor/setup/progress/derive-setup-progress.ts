// Setup progress (scenario-setup-ux R1.3 to R1.5, design "deriveSetupProgress"). One pure function
// over a plain snapshot of the session; it reads no clock, randomness or DOM, makes no server call
// and keeps no copy of its answer.
//
// STUB BOUNDARY: the 2d-editor `zones` and `demand` slices are still `notLoaded` placeholders in
// `EditorState`, so the function takes `SetupInputs`, a structural snapshot of the values it needs.
// `setupInputsFromState` (setup-inputs.ts) fills it from the real state where the slice exists and
// from an empty value where it does not. When 2d-editor tasks 15 to 18 land, only that adapter
// changes.
import type { MessageKey } from '../../../../shared';
export const STEP_IDS = ['area', 'places', 'entrances', 'trips', 'build', 'create'] as const;
export type StepId = (typeof STEP_IDS)[number];
export type StepStatus = 'todo' | 'ready' | 'done' | 'blocked' | 'stale';
export type AreaStatus = 'NONE' | 'PENDING' | 'PREPARING' | 'VALIDATING' | 'READY' | 'FAILED';
/** One Surrounding_Zone (an outside place) as the Entrances step needs it. */
export interface SurroundingInput {
  readonly zoneId: string;
  readonly name: string;
  /** The zone has a non-zero OD volume in some direction (design: only used directions count). */
  readonly usesAsOrigin: boolean;
  readonly usesAsDestination: boolean;
  readonly entranceCount: number;
  readonly exitCount: number;
}
export type BuildInput =
  | { readonly kind: 'none' }
  | { readonly kind: 'inFlight' }
  | { readonly kind: 'failed' }
  | {
      readonly kind: 'succeeded';
      /** What the build was made from. Compared with the current values to detect `stale`. */
      readonly zoneSetRevisionId: string;
      readonly draftFingerprint: string;
    };
export interface SetupInputs {
  readonly areaStatus: AreaStatus;
  readonly zoneSetReady: boolean;
  readonly zoneSetRevisionId: string | null;
  readonly internalZoneCount: number;
  readonly totalZoneCount: number;
  readonly surrounding: readonly SurroundingInput[];
  /** OD cells with a volume above zero, and whether `validateDemandDraft` found any error. */
  readonly positiveCellCount: number;
  readonly draftCellCount: number;
  readonly draftHasErrors: boolean;
  readonly totalTrips: number;
  readonly draftFingerprint: string;
  readonly build: BuildInput;
  readonly scenarioExists: boolean;
  /**
   * "Create scenario" can be sent from the browser. False (or absent) while `scenarios.create` has
   * no registered response contract (G-03). Read by the To do list wording only.
   */
  readonly createAvailable?: boolean;
}
export interface StepView {
  readonly id: StepId;
  readonly status: StepStatus;
  readonly summaryKey: MessageKey;
  readonly summaryParams: Readonly<Record<string, string | number>>;
  /** Present only when `status === 'blocked'`: the predecessor that is not done. */
  readonly blockedBy?: StepId;
  /** Plain sentence for `blocked` and `stale`. */
  readonly reasonKey?: MessageKey;
}
export interface SetupProgress {
  readonly steps: readonly StepView[];
  /** First step that is not `done`, else `create`. */
  readonly current: StepId;
}
export const EMPTY_SETUP_INPUTS: SetupInputs = Object.freeze<SetupInputs>({
  areaStatus: 'NONE',
  zoneSetReady: false,
  zoneSetRevisionId: null,
  internalZoneCount: 0,
  totalZoneCount: 0,
  surrounding: [],
  positiveCellCount: 0,
  draftCellCount: 0,
  draftHasErrors: false,
  totalTrips: 0,
  draftFingerprint: '',
  build: { kind: 'none' },
  scenarioExists: false,
});
/** A surrounding zone lacks a direction it uses. */
export function surroundingNeeds(s: SurroundingInput): { entrance: boolean; exit: boolean } {
  return {
    // Cars come FROM the zone when it is an origin: they need an entrance.
    entrance: s.usesAsOrigin && s.entranceCount === 0,
    exit: s.usesAsDestination && s.exitCount === 0,
  };
}
type Draft = Pick<StepView, 'summaryKey' | 'summaryParams'> & {
  status: Exclude<StepStatus, 'blocked'>;
};
function areaStep(i: SetupInputs): Draft {
  switch (i.areaStatus) {
    case 'READY':
      return { status: 'done', summaryKey: 'editor.setup.summary.area.done', summaryParams: {} };
    case 'PENDING':
    case 'PREPARING':
    case 'VALIDATING':
      return {
        status: 'ready',
        summaryKey: 'editor.setup.summary.area.working',
        summaryParams: {},
      };
    case 'FAILED':
      return { status: 'ready', summaryKey: 'editor.setup.summary.area.failed', summaryParams: {} };
    case 'NONE':
      return { status: 'todo', summaryKey: 'editor.setup.summary.area.none', summaryParams: {} };
  }
}
function placesStep(i: SetupInputs): Draft {
  const missing = i.surrounding.filter((s) => {
    const n = surroundingNeeds(s);
    return n.entrance || n.exit;
  }).length;
  const summary =
    i.totalZoneCount === 0
      ? { summaryKey: 'editor.setup.summary.places.none' as const, summaryParams: {} }
      : missing > 0
        ? {
            summaryKey: 'editor.setup.summary.places.missing' as const,
            summaryParams: { places: i.totalZoneCount, missing },
          }
        : {
            summaryKey: 'editor.setup.summary.places.count' as const,
            summaryParams: { places: i.totalZoneCount },
          };
  if (i.zoneSetReady && i.internalZoneCount >= 1) return { status: 'done', ...summary };
  return { status: i.totalZoneCount === 0 ? 'todo' : 'ready', ...summary };
}
/** An outside place has non-zero volume in a direction it has no marked entrance or exit for. */
export function hasDirectionMismatch(i: SetupInputs): boolean {
  return i.surrounding.some((s) => {
    const n = surroundingNeeds(s);
    return n.entrance || n.exit;
  });
}
function entrancesStep(i: SetupInputs): Draft {
  const enters = i.surrounding.reduce((n, s) => n + s.entranceCount, 0);
  const leaves = i.surrounding.reduce((n, s) => n + s.exitCount, 0);
  const summary =
    i.surrounding.length === 0
      ? { summaryKey: 'editor.setup.summary.entrances.none' as const, summaryParams: {} }
      : {
          summaryKey: 'editor.setup.summary.entrances.count' as const,
          summaryParams: { enters, leaves },
        };
  // Done when every outside place has at least one marked road segment. A direction mismatch is
  // reported separately (To do item, and it blocks Build only).
  const complete = i.surrounding.every((s) => s.entranceCount + s.exitCount >= 1);
  return { status: complete ? 'done' : 'ready', ...summary };
}
function tripsStep(i: SetupInputs): Draft {
  if (i.draftHasErrors) {
    return { status: 'ready', summaryKey: 'editor.setup.summary.trips.errors', summaryParams: {} };
  }
  if (i.positiveCellCount >= 1) {
    return {
      status: 'done',
      summaryKey: 'editor.setup.summary.trips.count',
      summaryParams: { trips: Math.round(i.totalTrips) },
    };
  }
  return {
    status: i.draftCellCount === 0 ? 'todo' : 'ready',
    summaryKey: 'editor.setup.summary.trips.none',
    summaryParams: {},
  };
}
/** True when a successful build no longer matches the current zone set or trips. */
export function isBuildStale(i: SetupInputs): boolean {
  return (
    i.build.kind === 'succeeded' &&
    (i.build.zoneSetRevisionId !== i.zoneSetRevisionId ||
      i.build.draftFingerprint !== i.draftFingerprint)
  );
}
function buildStep(i: SetupInputs): Draft {
  switch (i.build.kind) {
    case 'inFlight':
      return {
        status: 'ready',
        summaryKey: 'editor.setup.summary.build.working',
        summaryParams: {},
      };
    case 'failed':
      return {
        status: 'ready',
        summaryKey: 'editor.setup.summary.build.failed',
        summaryParams: {},
      };
    case 'none':
      return { status: 'todo', summaryKey: 'editor.setup.summary.build.none', summaryParams: {} };
    case 'succeeded':
      return isBuildStale(i)
        ? { status: 'stale', summaryKey: 'editor.setup.summary.build.stale', summaryParams: {} }
        : { status: 'done', summaryKey: 'editor.setup.summary.build.done', summaryParams: {} };
  }
}
function createStep(i: SetupInputs): Draft {
  return i.scenarioExists
    ? { status: 'done', summaryKey: 'editor.setup.summary.create.done', summaryParams: {} }
    : { status: 'ready', summaryKey: 'editor.setup.summary.create.none', summaryParams: {} };
}
const RULES: Readonly<Record<StepId, (i: SetupInputs) => Draft>> = {
  area: areaStep,
  places: placesStep,
  entrances: entrancesStep,
  trips: tripsStep,
  build: buildStep,
  create: createStep,
};
const BLOCKED_REASON: Readonly<Record<Exclude<StepId, 'create'>, MessageKey>> = {
  area: 'editor.setup.blockedBy.area',
  places: 'editor.setup.blockedBy.places',
  entrances: 'editor.setup.blockedBy.entrances',
  trips: 'editor.setup.blockedBy.trips',
  build: 'editor.setup.blockedBy.build',
};
const MISMATCH_REASON: MessageKey = 'editor.setup.blockedBy.mismatch';
/** Direct prerequisites. Entrances and Trips never block each other. */
export const PREREQUISITES: Readonly<Record<StepId, readonly Exclude<StepId, 'create'>[]>> = {
  area: [],
  places: ['area'],
  entrances: ['places'],
  trips: ['places'],
  build: ['entrances', 'trips'],
  create: ['build'],
};
export function deriveSetupProgress(inputs: SetupInputs): SetupProgress {
  // A scenario cannot exist without a READY area, zone set and demand revision, so every step
  // that led to it is done, whatever the session has loaded about them.
  if (inputs.scenarioExists) {
    return {
      steps: STEP_IDS.map((id): StepView => ({
        id,
        status: 'done',
        summaryKey:
          id === 'create'
            ? 'editor.setup.summary.create.done'
            : 'editor.setup.summary.fromScenario',
        summaryParams: {},
      })),
      current: 'create',
    };
  }
  const steps: StepView[] = [];
  const byId = new Map<StepId, StepView>();
  for (const id of STEP_IDS) {
    const own = RULES[id](inputs);
    const missing = PREREQUISITES[id].find((p) => byId.get(p)?.status !== 'done');
    let view: StepView;
    if (missing !== undefined) {
      view = {
        id,
        status: 'blocked',
        summaryKey: own.summaryKey,
        summaryParams: own.summaryParams,
        blockedBy: missing,
        reasonKey: BLOCKED_REASON[missing],
      };
    } else if (id === 'build' && hasDirectionMismatch(inputs)) {
      view = {
        id,
        status: 'blocked',
        summaryKey: own.summaryKey,
        summaryParams: own.summaryParams,
        blockedBy: 'entrances',
        reasonKey: MISMATCH_REASON,
      };
    } else if (own.status === 'stale') {
      view = { id, ...own, reasonKey: 'editor.setup.stale.build' };
    } else {
      view = { id, ...own };
    }
    steps.push(view);
    byId.set(id, view);
  }
  // First step that is not done. If that step is blocked (a direction mismatch), the work is in the
  // step that blocks it.
  const firstOpen = steps.find((s) => s.status !== 'done');
  const current: StepId =
    firstOpen === undefined
      ? 'create'
      : firstOpen.status === 'blocked'
        ? (firstOpen.blockedBy ?? firstOpen.id)
        : firstOpen.id;
  return { steps, current };
}
