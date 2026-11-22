// What the study area selector shows while the network prepares. Pure. Success is only ever
// derived from a server `READY`; there is no percentage because the server reports none.
import type { LocalMessageKey } from '../i18n/editor-messages';
import type { StudyAreaCreate } from '../session/editor-state';

export type AreaStageId = 'sending' | 'PENDING' | 'PREPARING' | 'VALIDATING' | 'READY';

export const AREA_STAGES: readonly {
  readonly id: AreaStageId;
  readonly stepKey: LocalMessageKey;
  readonly chipKey: LocalMessageKey;
}[] = [
  { id: 'sending', stepKey: 'editor.working.step.sending', chipKey: 'editor.working.chip.sending' },
  { id: 'PENDING', stepKey: 'editor.working.step.PENDING', chipKey: 'editor.working.chip.PENDING' },
  {
    id: 'PREPARING',
    stepKey: 'editor.working.step.PREPARING',
    chipKey: 'editor.working.chip.PREPARING',
  },
  {
    id: 'VALIDATING',
    stepKey: 'editor.working.step.VALIDATING',
    chipKey: 'editor.working.chip.VALIDATING',
  },
  { id: 'READY', stepKey: 'editor.working.step.READY', chipKey: 'editor.working.chip.READY' },
];

export type AreaProgress =
  | {
      readonly tone: 'working' | 'success';
      readonly index: number;
      /** The shimmer headline (the existing status copy; "Sending" while the request is out). */
      readonly headlineKey: LocalMessageKey;
    }
  | { readonly tone: 'failed'; readonly index: null; readonly headlineKey: LocalMessageKey };

const HEADLINE: Readonly<Record<AreaStageId, LocalMessageKey>> = {
  sending: 'editor.working.headline.sending',
  PENDING: 'editor.studyArea.status.PENDING',
  PREPARING: 'editor.studyArea.status.PREPARING',
  VALIDATING: 'editor.studyArea.status.VALIDATING',
  READY: 'editor.studyArea.status.READY',
};

/**
 * `null` when nothing is in progress and no result is known (nothing to show). A request that
 * failed before the server answered is not progress: the selector shows its error instead.
 */
export function areaProgress(
  create: StudyAreaCreate,
  areaStatus: string | null,
): AreaProgress | null {
  // A request in flight is a new attempt: a READY or FAILED area left from an earlier one says
  // nothing about it, so the result is read only when no request is running.
  if (create.kind === 'inFlight') {
    return { tone: 'working', index: 0, headlineKey: HEADLINE.sending };
  }
  if (create.kind !== 'polling') {
    if (areaStatus === 'FAILED') {
      return { tone: 'failed', index: null, headlineKey: 'editor.studyArea.status.FAILED' };
    }
    if (areaStatus === 'READY') {
      return { tone: 'success', index: 4, headlineKey: HEADLINE.READY };
    }
    return null;
  }
  const id: AreaStageId =
    areaStatus === 'PREPARING' || areaStatus === 'VALIDATING' ? areaStatus : 'PENDING';
  const index = AREA_STAGES.findIndex((s) => s.id === id);
  return { tone: 'working', index, headlineKey: HEADLINE[id] };
}
