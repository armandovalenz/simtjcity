import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { deriveRunGate, type RunGateInputs } from './run-gate';

const inputs = fc.record({
  runCreateAllowed: fc.boolean(),
  areaMode: fc.boolean(),
  readOnly: fc.boolean(),
  scenarioVersionId: fc.option(fc.constantFrom('v000001', 'v000002'), { nil: null }),
  validationValid: fc.boolean(),
  hasUnsavedChanges: fc.boolean(),
  previewOpen: fc.boolean(),
});

/** The rule table of design "Session", written as separate cases rather than as the code is. */
function expected(i: RunGateInputs): ReturnType<typeof deriveRunGate> {
  if (!i.runCreateAllowed) return { visible: false, enabled: false };
  if (i.areaMode) return { visible: false, enabled: false };
  const v = i.scenarioVersionId === null ? {} : { scenarioVersionId: i.scenarioVersionId };
  if (i.readOnly) {
    if (i.validationValid) return { visible: true, enabled: true, ...v };
    return { visible: true, enabled: false, reason: 'VALIDATION_ERRORS' };
  }
  if (i.hasUnsavedChanges || i.previewOpen) {
    return { visible: true, enabled: false, reason: 'UNSAVED_CHANGES' };
  }
  if (!i.validationValid) return { visible: true, enabled: false, reason: 'VALIDATION_ERRORS' };
  return { visible: true, enabled: true, ...v };
}

// Feature: 2d-editor, Property 22: The Run_Gate follows its rule table
describe('Feature: 2d-editor', () => {
  it('Property 22: The Run_Gate follows its rule table (Validates: Requirements 6.5, 6.7, 12.5, 16.2, 16.3, 16.4, 16.5, 25.5)', () => {
    fc.assert(
      fc.property(inputs, (i) => {
        expect(deriveRunGate(i)).toEqual(expected(i));
      }),
    );
  });
});
