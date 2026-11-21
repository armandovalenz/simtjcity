// View model of the Area step (scenario-setup-ux R13.8, R13.9, R13.10, R13.11, R13.20). Pure: turns
// the selector slice into the text keys and numbers the step shows. No React, no DOM.
import type { MessageKey } from '../../../../shared';
import { boxAreaKm2 } from '../../study-area/box-draft';
import type { BoxNote } from '../../study-area/box-interaction';
import {
  prepareBlock,
  selectorValidity,
  type BoundaryFieldCode,
  type PrepareBlock,
  type StudyAreaSelectorState,
} from '../../study-area/study-area-state';
export interface TextRef {
  readonly key: MessageKey;
  readonly params: Readonly<Record<string, string>>;
}
const text = (key: MessageKey, params: Record<string, string> = {}): TextRef => ({ key, params });
export interface AreaView {
  readonly hasBox: boolean;
  readonly sizeKm2: number | null;
  readonly maxKm2: number | null;
  /** 0 to 1, for the size bar. */
  readonly sizeRatio: number;
  readonly valid: boolean;
  /** "Valid" or the reason the box is not valid; null while there is no box. */
  readonly validity: TextRef | null;
  readonly note: TextRef | null;
  readonly block: PrepareBlock | null;
  /** The sentence beside a disabled "Prepare area"; null when it is enabled. */
  readonly blockReason: TextRef | null;
}
const BOUNDARY_TEXT: Readonly<Record<BoundaryFieldCode, MessageKey>> = {
  OUTSIDE_FIXTURE_BOUNDARY: 'editor.studyArea.invalid.outside',
  AREA_TOO_LARGE: 'editor.studyArea.invalid.tooLarge',
  NOT_A_BOX: 'editor.studyArea.invalid.notABox',
  SELF_INTERSECTING: 'editor.studyArea.invalid.selfIntersecting',
};
export function boundaryText(code: BoundaryFieldCode, maxKm2: number | null): TextRef {
  return text(BOUNDARY_TEXT[code], { maxKm2: String(maxKm2 ?? '') });
}
function noteText(note: BoxNote | null, size: number | null, max: number | null): TextRef | null {
  switch (note) {
    case null:
      return null;
    case 'wholeArea':
      return text('editor.setup.area.note.wholeArea', { size: (size ?? 0).toFixed(2) });
    case 'wholeAreaTooLarge':
      return text('editor.setup.area.note.wholeAreaTooLarge', { max: String(max ?? '') });
    case 'clampedToArea':
      return text('editor.setup.area.note.clampedToArea');
    case 'cappedAtMax':
      return text('editor.setup.area.note.cappedAtMax', { max: String(max ?? '') });
  }
}
export function deriveAreaView(s: StudyAreaSelectorState): AreaView {
  const bounds = s.bounds.kind === 'ready' ? s.bounds.bounds : null;
  const box = s.box.box;
  const maxKm2 = bounds?.maxKm2 ?? null;
  const sizeKm2 = box === null ? null : boxAreaKm2(box);
  const validity = selectorValidity(s);
  const valid = validity?.valid ?? false;
  let validityText: TextRef | null = null;
  if (validity !== null) {
    const code = validity.codes[0];
    validityText =
      code === undefined ? text('editor.setup.area.validity') : boundaryText(code, maxKm2);
  }
  const block = prepareBlock(s);
  let blockReason: TextRef | null = null;
  switch (block) {
    case null:
      break;
    case 'noBounds':
      blockReason = text(
        s.bounds.kind === 'error'
          ? 'editor.setup.area.boundsError'
          : 'editor.setup.area.boundsLoading',
      );
      break;
    case 'noBox':
      blockReason = text('editor.setup.area.noBox');
      break;
    case 'invalid':
      blockReason = validityText;
      break;
    case 'nameRequired':
      blockReason = text('editor.studyArea.nameRequired');
      break;
    case 'inFlight':
      // The status text next to the button (PrepareStatus) is the reason; it is not repeated.
      blockReason = null;
      break;
  }
  return {
    hasBox: box !== null,
    sizeKm2,
    maxKm2,
    sizeRatio:
      sizeKm2 === null || maxKm2 === null || maxKm2 <= 0 ? 0 : Math.min(1, sizeKm2 / maxKm2),
    valid,
    validity: validityText,
    note: noteText(s.box.note, sizeKm2, maxKm2),
    block,
    blockReason,
  };
}
