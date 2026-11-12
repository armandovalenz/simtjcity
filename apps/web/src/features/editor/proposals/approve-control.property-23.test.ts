// Feature: 2d-editor, Property 23: "Approve as new version" follows its rule table
import type { ValidationIssue, ValidationResult } from '@simtj/scenario-engine';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { approveControlState } from './proposal-preview';

const issue = (severity: 'ERROR' | 'WARNING', index: number): ValidationIssue => ({
  code: severity === 'ERROR' ? 'UNKNOWN_REFERENCE' : 'TRIPS_MAY_REROUTE',
  severity,
  message: 'm',
  affectedIds: [`x${String(index)}`],
});

const arbValidation: fc.Arbitrary<ValidationResult> = fc
  .array(fc.constantFrom<'ERROR' | 'WARNING'>('ERROR', 'WARNING'), { maxLength: 12 })
  .map((severities) => ({
    valid: !severities.includes('ERROR'),
    issues: severities.map((severity, index) => issue(severity, index)),
    truncated: false,
  }));

describe('Feature: 2d-editor', () => {
  it('Property 23: "Approve as new version" follows its rule table (Validates: Requirements 17.9, 17.13, 17.14, 17.15)', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        arbValidation,
        fc.boolean(),
        (allowed, validation, networkMismatch) => {
          const result = approveControlState({ allowed, validation, networkMismatch });
          const errors = validation.issues.filter((i) => i.severity === 'ERROR').length;
          if (!allowed) expect(result).toEqual({ kind: 'absent' });
          else if (networkMismatch) {
            expect(result).toEqual({ kind: 'disabled', reason: 'networkMismatch' });
          } else if (errors > 0) {
            expect(result).toEqual({ kind: 'disabled', reason: 'invalid', errorCount: errors });
          } else expect(result).toEqual({ kind: 'enabled' });
        },
      ),
    );
  });
});
