// Adapter from `@simtj/scenario-engine` to the PatchValidator port. The module is loaded at
// run time and checked structurally, because the package's public API (buildNetworkContext,
// validatePatchSet) is delivered by the 2d-editor spec and may not be present in a checkout
// that has not merged it. A missing API is a stated error, never a silent pass.
import type {
  PatchValidationIssue,
  PatchValidationOutcome,
  PatchValidator,
} from '../ports/patch-validator.js';

/** The part of the scenario-engine module this service uses. */
export interface ScenarioEngineModule {
  buildNetworkContext(
    index: unknown,
    roads: unknown,
  ): { readonly ok: true; readonly context: unknown } | { readonly ok: false };
  validatePatchSet(
    patchSet: unknown,
    context: unknown,
  ): {
    readonly issues: readonly {
      readonly code: string;
      readonly severity: 'ERROR' | 'WARNING';
      readonly opId?: string;
      readonly affectedIds: readonly string[];
    }[];
  };
}

export const SCENARIO_ENGINE_UNAVAILABLE =
  '@simtj/scenario-engine does not export buildNetworkContext and validatePatchSet';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Narrows an imported module namespace to the API above, or `undefined` when absent. */
export function asScenarioEngine(mod: unknown): ScenarioEngineModule | undefined {
  if (!isRecord(mod)) return undefined;
  const build = mod['buildNetworkContext'];
  const validate = mod['validatePatchSet'];
  if (typeof build !== 'function' || typeof validate !== 'function') return undefined;
  return mod as unknown as ScenarioEngineModule;
}

/**
 * Imports the package. The literal specifier lets esbuild bundle it into the Lambda;
 * `specifier` overrides it for tests that load a built copy.
 */
export async function loadScenarioEngine(specifier?: string): Promise<ScenarioEngineModule> {
  const mod: unknown =
    specifier === undefined ? await import('@simtj/scenario-engine') : await import(specifier);
  const engine = asScenarioEngine(mod);
  if (engine === undefined) throw new Error(SCENARIO_ENGINE_UNAVAILABLE);
  return engine;
}

export function createPatchValidator(engine: ScenarioEngineModule): PatchValidator {
  return {
    validate({ patchSet, index, roads }): PatchValidationOutcome {
      const context = engine.buildNetworkContext(index, roads);
      if (!context.ok) return { kind: 'CONTEXT_INVALID' };
      const result = engine.validatePatchSet(patchSet, context.context);
      const issues: PatchValidationIssue[] = result.issues.map((issue) => ({
        code: issue.code,
        severity: issue.severity,
        ...(issue.opId === undefined ? {} : { opId: issue.opId }),
        affectedIds: issue.affectedIds,
      }));
      return { kind: 'ISSUES', issues };
    },
  };
}
