// R-02 guard for the Pydantic generation step (design "ContractModel base", DC-22).
// Kept apart from generate.ts, which runs the pipeline on import, so it can be
// unit-tested without spawning uv.

import { GenerationError } from './json-schema.js';

/**
 * The bundle marks discriminated unions with `discriminator`; the pinned
 * generator turns them into `Field(discriminator=...)`. Throws rather than
 * ship plain unions if a generator change stops doing so.
 *
 * @param bundle text of `_bundle.schema.json`
 * @param models text of the generated `models.py`
 */
export function assertDiscriminatorsKept(bundle: string, models: string): void {
  if (bundle.includes('"discriminator"') && !models.includes('Field(discriminator=')) {
    throw new GenerationError('GEN-PYMODELS', [
      'GEN-PYMODELS datamodel-codegen ignored the discriminator keyword (R-02)',
    ]);
  }
}
