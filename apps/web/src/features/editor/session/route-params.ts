// Route parameters of the editor (Requirement 1.1, 25.1, ED-8). Pure.
// `?scenarioId`, `versionId`, `areaId` and `view=studyArea` are parsed with the contract ID
// patterns. A scenario opens Version mode, an area without a scenario opens Area_Mode, and any
// invalid value shows the scenario picker instead of guessing.
import { ID_PATTERNS, VersionIdSchema } from '@simtj/contracts';

export type EditorMode = 'picker' | 'version' | 'area';

export interface EditorRoute {
  readonly mode: EditorMode;
  readonly scenarioId?: string;
  readonly versionId?: string;
  readonly areaId?: string;
  readonly view?: 'studyArea';
}

const PICKER: EditorRoute = Object.freeze({ mode: 'picker' });

type Params = Pick<URLSearchParams, 'get'>;

/** `null` = absent, `undefined` = present but invalid. */
function read(params: Params, key: string, ok: (v: string) => boolean): string | null | undefined {
  const raw = params.get(key);
  if (raw === null) return null;
  return ok(raw) ? raw : undefined;
}

export function parseEditorRoute(search: string | Params): EditorRoute {
  const params: Params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const scenarioId = read(params, 'scenarioId', (v) => ID_PATTERNS.scn.test(v));
  const areaId = read(params, 'areaId', (v) => ID_PATTERNS.area.test(v));
  const versionId = read(params, 'versionId', (v) => VersionIdSchema.safeParse(v).success);
  const view = read(params, 'view', (v) => v === 'studyArea');
  if (
    scenarioId === undefined ||
    areaId === undefined ||
    versionId === undefined ||
    view === undefined
  ) {
    return PICKER;
  }
  const viewPart = view === null ? {} : { view: 'studyArea' as const };
  if (scenarioId !== null) {
    return {
      mode: 'version',
      scenarioId,
      ...(versionId === null ? {} : { versionId }),
      ...(areaId === null ? {} : { areaId }),
      ...viewPart,
    };
  }
  // A version without its scenario cannot be read.
  if (versionId !== null) return PICKER;
  if (areaId !== null) return { mode: 'area', areaId, ...viewPart };
  return view === null ? PICKER : { mode: 'picker', ...viewPart };
}
