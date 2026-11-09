// `lib/aspects/nag.ts` — wiring the cdk-nag `AwsSolutionsChecks` rule pack.
//
// Requirement 3 criterion 11: synth reports zero *unsuppressed* `AwsSolutions`
// errors, and every suppression carries a rule ID and a written reason. The rule
// pack is a cdk-nag `IAspect`; this module applies it once across the whole app
// and then registers the suppressions from `lib/nag-suppressions.ts` on each
// stack, so no suppression is ever written inline at a construct out of a
// reviewer's sight.
//
// The design "Aspects applied in bin/app.ts" table applies this at the app
// level, next to `TagAspect` and `LogGroupAspect`. `bin/app.ts` (task 8.1) calls
// `applyNagChecks(app)` after constructing every stack and before `app.synth()`,
// so an unsuppressed finding fails synth — which is exactly the gate 3.11 wants.

import { Aspects, Stack, type App } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';

import { applyNagSuppressions } from '../nag-suppressions.js';

/** Options for the cdk-nag integration. */
export interface NagOptions {
  /**
   * Emit extended explanatory text on every finding (cdk-nag `verbose`).
   * Defaults to `true` so a synth failure in CI names the control and the fix,
   * not just a rule ID.
   */
  readonly verbose?: boolean;
  /**
   * Log suppressed findings as informational messages (cdk-nag `logIgnores`),
   * so the synth log records which rules were suppressed and where. Defaults to
   * `true`, keeping the suppression decisions auditable in the build output.
   */
  readonly logSuppressions?: boolean;
  /**
   * Write cdk-nag compliance reports into the app's output directory (cdk-nag
   * `reports`). Defaults to `true`; the reports land in `cdk.out/` and the
   * cdk-out scan (test task 8) can read them.
   */
  readonly reports?: boolean;
}

/**
 * Apply `AwsSolutionsChecks` across the whole app and register every suppression
 * from `lib/nag-suppressions.ts` on each stack.
 *
 * The rule pack is added at the `App` scope so it visits every stack and every
 * construct beneath it. Suppressions are applied per stack: iterating the app's
 * child stacks and calling `applyNagSuppressions`, which is a no-op for a stack
 * with no registered entries. The order (pack first, suppressions second) does
 * not matter to cdk-nag — suppressions are consulted when the aspect runs at
 * synth, not when they are registered — but applying the pack first keeps the
 * reading order aligned with the design table.
 */
export function applyNagChecks(app: App, options: NagOptions = {}): void {
  Aspects.of(app).add(
    new AwsSolutionsChecks({
      verbose: options.verbose ?? true,
      logIgnores: options.logSuppressions ?? true,
      reports: options.reports ?? true,
    }),
  );

  for (const child of app.node.children) {
    if (Stack.isStack(child)) {
      applyNagSuppressions(child);
    }
  }
}
