// Seed documents for the bound fixture generator (Requirement 20.5). Each seed
// is a valid document of its Contract. `tools/bound-fixtures.ts` takes the
// first seed field that carries a bound and pushes it one element, character or
// unit past the bound. Every registered Contract that uses a bound needs seeds
// that reach each of its bounded fields; generation fails otherwise.
//
// Contract families add their seeds here as they land. A seed reaches a field
// inside an array only when the array holds at least one item, and a field of
// an optional or nullable property only when the seed sets it.

import type { Growth } from './growth-rules.js';
import type { JsonValue } from './json-schema.js';

export interface BoundFixtureSeed {
  readonly document: JsonValue;
  /**
   * Builds item `index` when an array at `pointer` is grown past its bound.
   * Defaults to a copy of the last seed item; set it when the items must stay
   * distinct, so the bound is the only defect (for example unique IDs).
   */
  readonly arrayItem?: (pointer: string, index: number, template: JsonValue) => JsonValue;
  /**
   * Growth rule (`tools/growth-rules.ts`) per JSON Pointer of a bounded field.
   * When set, the fixture for that field is built by the rule, whether it is
   * committed as a document or as a recipe. A fixture over
   * `MAX_COMMITTED_FIXTURE_BYTES` without an entry uses `pad-ascii` for
   * strings and `repeat-last-item` for arrays (design DC-23). `arrayItem` is
   * not serializable, so a recipe never uses it: give a growth rule instead.
   */
  readonly growth?: Readonly<Record<string, Growth>>;
}

const CORRELATION_ID = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

export const BOUND_FIXTURE_SEEDS: Readonly<Record<string, readonly BoundFixtureSeed[]>> =
  Object.freeze({
    ErrorEnvelope: [
      {
        document: {
          code: 'VALIDATION_ERROR',
          message: 'The request failed validation.',
          correlationId: CORRELATION_ID,
          retryable: false,
          fieldErrors: [{ path: '/name', code: 'REQUIRED', message: 'This field is required.' }],
        },
      },
    ],
  });
