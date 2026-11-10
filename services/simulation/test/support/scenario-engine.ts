// Loads the real `@simtj/scenario-engine` Patch_Set_Validator for tests that must exercise it
// (10.2, 9.7). The package is a workspace dependency and resolves normally; if it does not
// export the API the load throws, so the dependent tests fail instead of being skipped.
import { createPatchValidator, loadScenarioEngine } from '../../src/adapters/scenario-engine.js';
import type { PatchValidator } from '../../src/ports/patch-validator.js';

/** The real validator. Throws when the engine is unavailable (fail closed, never skip). */
export async function loadRealPatchValidator(): Promise<PatchValidator> {
  return createPatchValidator(await loadScenarioEngine());
}
