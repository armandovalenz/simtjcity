// Built-code policy for the CDK app entry (`bin/app.ts`).
//
// CDK cannot tell `cdk synth` from `cdk deploy`: both run the same app. A
// deploy of a stack whose Lambda build output is missing silently ships the
// inline placeholder ("placeholder: build the owning service before deploy"),
// which breaks the function at run time (incident: SimTJ-Dev-Auth
// PreTokenGeneration, login broke).
//
// So the app is strict by default: `requireBuiltCode` is `true` unless the
// operator opts out with `-c allowPlaceholderCode=true`. Only the `synth`
// package script (and CI synth through it) passes that opt-in. An explicit
// `-c requireBuiltCode=...` always wins over the default.
import type { ContextReader } from './config.js';

/** `true` for the boolean `true` or the string `'true'` (`-c` arrives as a string). */
function isTrue(value: unknown): boolean {
  return value === true || value === 'true';
}

/**
 * Wrap a context reader so `requireBuiltCode` defaults to `true` unless
 * `allowPlaceholderCode` is set. Every other key passes through unchanged.
 */
export function withBuiltCodePolicy(ctx: ContextReader): ContextReader {
  return {
    tryGetContext(key: string): unknown {
      const value = ctx.tryGetContext(key);
      if (key === 'requireBuiltCode' && (value === undefined || value === null)) {
        return !isTrue(ctx.tryGetContext('allowPlaceholderCode'));
      }
      return value;
    },
  };
}
