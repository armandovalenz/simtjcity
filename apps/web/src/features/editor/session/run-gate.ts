// Run_Gate derivation (Requirements 6.5 to 6.7, 12.5, 16.2 to 16.5, 25.5). Pure. The returned
// shape is the shell's `RunGate`, published on `editor.runGate`.
import type { RunGate } from '../../../shared';

export interface RunGateInputs {
  readonly runCreateAllowed: boolean;
  readonly areaMode: boolean;
  readonly readOnly: boolean;
  readonly scenarioVersionId: string | null;
  /** True when no ERROR issue exists; warnings never disable the gate (12.5). */
  readonly validationValid: boolean;
  readonly hasUnsavedChanges: boolean;
  readonly previewOpen: boolean;
}

const HIDDEN: RunGate = Object.freeze({ visible: false, enabled: false });

export function deriveRunGate(i: RunGateInputs): RunGate {
  if (!i.runCreateAllowed || i.areaMode) return HIDDEN;
  const withVersion =
    i.scenarioVersionId === null ? {} : { scenarioVersionId: i.scenarioVersionId };
  if (i.readOnly) {
    return i.validationValid
      ? { visible: true, enabled: true, ...withVersion }
      : { visible: true, enabled: false, reason: 'VALIDATION_ERRORS' };
  }
  if (i.previewOpen || i.hasUnsavedChanges) {
    return { visible: true, enabled: false, reason: 'UNSAVED_CHANGES' };
  }
  if (!i.validationValid) return { visible: true, enabled: false, reason: 'VALIDATION_ERRORS' };
  return { visible: true, enabled: true, ...withVersion };
}
