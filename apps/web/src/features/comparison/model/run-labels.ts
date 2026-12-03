// Human-readable run names (Requirement 18). Pure. A run is named "{scenarioName} · v{version}"
// from its scenario `name` and the number of its scenario version. While the name is loading, or
// after the scenario read failed, the label is the runId itself, so a run is never unnamed.
import type { Translator } from './format';

export interface RunLabel {
  readonly runId: string;
  /** The scenario `name`; `null` while loading or after a failed read. */
  readonly scenarioName: string | null;
  /** `v000003` gives 3; `null` for a value that is not a version ID. */
  readonly versionNumber: number | null;
  /** `comparison.runLabel`, or the runId when there is no name or no version number. */
  readonly label: string;
  /** True when `label` is the scenario-name form, false when it is the runId fallback. */
  readonly named: boolean;
}

/** One run's identity, as `ComparisonResult.provenance` or a `Run` carries it. */
export interface RunRef {
  readonly runId: string;
  readonly scenarioId: string;
  readonly scenarioVersionId: string;
}

const VERSION_ID = /^v([0-9]{6})$/u;

/** The number of a `v000001`-form scenario version ID; `null` for anything else, `v000000` too. */
export function parseVersionNumber(versionId: string): number | null {
  const match = VERSION_ID.exec(versionId);
  if (match?.[1] === undefined) return null;
  const n = Number.parseInt(match[1], 10);
  return n >= 1 ? n : null;
}

export function runLabelFor(
  input: {
    readonly runId: string;
    readonly scenarioName: string | null;
    readonly scenarioVersionId: string | null;
  },
  t: Translator,
): RunLabel {
  const versionNumber =
    input.scenarioVersionId === null ? null : parseVersionNumber(input.scenarioVersionId);
  const named = input.scenarioName !== null && versionNumber !== null;
  return {
    runId: input.runId,
    scenarioName: input.scenarioName,
    versionNumber,
    label: named
      ? t('comparison.runLabel', {
          scenarioName: input.scenarioName,
          version: String(versionNumber),
        })
      : input.runId,
    named,
  };
}

/** The runId fallback label of a run whose identity is not known yet. */
export const unnamedRun = (runId: string): RunLabel => ({
  runId,
  scenarioName: null,
  versionNumber: null,
  label: runId,
  named: false,
});

/**
 * One label per run. `names` maps a scenarioId to its name, or to `null` when the read failed; a
 * scenarioId that is absent is still loading. Both give the runId fallback.
 */
export function buildRunLabels(
  refs: readonly RunRef[],
  names: ReadonlyMap<string, string | null>,
  t: Translator,
): ReadonlyMap<string, RunLabel> {
  const out = new Map<string, RunLabel>();
  for (const ref of refs) {
    out.set(
      ref.runId,
      runLabelFor(
        {
          runId: ref.runId,
          scenarioName: names.get(ref.scenarioId) ?? null,
          scenarioVersionId: ref.scenarioVersionId,
        },
        t,
      ),
    );
  }
  return out;
}
