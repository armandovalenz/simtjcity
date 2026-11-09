// Loads the real `@simtj/scenario-engine` Patch_Set_Validator for tests that must exercise it
// (10.2, 9.7). The package API (buildNetworkContext, validatePatchSet) is delivered by the
// 2d-editor spec. `SIMTJ_SCENARIO_ENGINE_MODULE` may name a built copy (a file URL) so the
// tests run before that spec is merged into this checkout. When neither is available the
// dependent tests are skipped with a stated reason (see `ENGINE_BLOCKER`), never passed.
import { createPatchValidator, asScenarioEngine } from '../../src/adapters/scenario-engine.js';
import type { PatchValidator } from '../../src/ports/patch-validator.js';

export const ENGINE_MODULE_ENV = 'SIMTJ_SCENARIO_ENGINE_MODULE';

export const ENGINE_BLOCKER =
  '@simtj/scenario-engine does not export validatePatchSet in this checkout (2d-editor spec, ' +
  `feat/scenario-engine-1, is not merged). Set ${ENGINE_MODULE_ENV} to a built copy to run.`;

/** The real validator, or `undefined` when the engine is not available here. */
export async function loadRealPatchValidator(): Promise<PatchValidator | undefined> {
  const override = process.env[ENGINE_MODULE_ENV];
  try {
    const mod: unknown = await import(override ?? '@simtj/scenario-engine');
    const engine = asScenarioEngine(mod);
    return engine === undefined ? undefined : createPatchValidator(engine);
  } catch {
    return undefined;
  }
}
