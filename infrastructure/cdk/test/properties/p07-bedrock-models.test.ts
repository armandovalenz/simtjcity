// Feature: infrastructure-security, Property 7: Bedrock model list
//
// Property 7 (design "Correctness Properties"; Requirements 13.3, 13.8):
// `resolveBedrock(raw)` accepts a Bedrock model ARN list exactly when the list
// is non-empty, carries no IAM wildcard characters, and contains at least one
// `inference-profile/` ARN; on acceptance it returns the frozen list plus the
// derived `inferenceProfileId`, and on any violation it throws `ConfigError`
// `SIMTJ_CONFIG_INVALID: bedrockModelArns`.
//
// The rules, re-derived here independently from the requirements so the property
// compares `resolveBedrock` with a reference it does not share code with:
//   - 13.3: the list must be non-empty; an absent value or an empty array is
//     `SIMTJ_CONFIG_INVALID: bedrockModelArns`.
//   - 13.8: no ARN may contain an IAM wildcard (`*` or `?`); a wildcard-bearing
//     ARN is `SIMTJ_CONFIG_INVALID: bedrockModelArns`.
//   - 13.3: the list must contain at least one ARN with the `inference-profile/`
//     marker; otherwise it is `SIMTJ_CONFIG_INVALID: bedrockModelArns`.
//   - 13.3: `inferenceProfileId` is the resource suffix after `inference-profile/`
//     of the FIRST such ARN whose suffix is non-empty. An ARN that ends exactly
//     at the marker (empty suffix) still counts as carrying the marker but does
//     not supply the id, so an input whose only `inference-profile/` ARN has an
//     empty suffix is rejected.
//
// The reference below encodes this from scratch and never calls the function
// under test. The generators drive every branch: arrays mixing foundation-model
// ARNs and inference-profile ARNs (with varied, possibly-empty suffixes), empty
// lists, wildcard-bearing ARNs, and order variation so the "first
// inference-profile" rule is exercised regardless of where the marker lands.
//
// Validates: Requirements 13.3, 13.8

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ConfigError, resolveBedrock } from '../../lib/config.js';

const MARKER = 'inference-profile/';

/**
 * Independent reference: re-derive the acceptance decision and, on acceptance,
 * the derived `inferenceProfileId`, straight from 13.3 and 13.8 — never by
 * calling `resolveBedrock`.
 */
function reference(
  arns: readonly string[],
): { ok: true; inferenceProfileId: string } | { ok: false } {
  if (arns.length === 0) return { ok: false };
  for (const arn of arns) {
    if (arn.includes('*') || arn.includes('?')) return { ok: false };
  }
  let inferenceProfileId: string | undefined;
  for (const arn of arns) {
    const at = arn.indexOf(MARKER);
    if (at !== -1 && inferenceProfileId === undefined) {
      const id = arn.slice(at + MARKER.length);
      if (id.length > 0) inferenceProfileId = id;
    }
  }
  if (inferenceProfileId === undefined) return { ok: false };
  return { ok: true, inferenceProfileId };
}

/** A foundation-model ARN with no `inference-profile/` marker and no wildcard. */
const foundationArn = fc
  .constantFrom(
    'claude-3-5-sonnet-20241022-v2:0',
    'claude-3-haiku-20240307-v1:0',
    'amazon.titan-text-express-v1',
    'meta.llama3-70b-instruct-v1:0',
  )
  .map((model) => `arn:aws:bedrock:us-west-2::foundation-model/${model}`);

/**
 * An inference-profile ARN with a varied resource suffix. The suffix may be
 * empty, exercising the "marker present but no usable id" case.
 */
const inferenceProfileArn = fc
  .constantFrom(
    'us.anthropic.claude-3-5-sonnet-20241022-v2:0',
    'us.anthropic.claude-sonnet-4-20250514-v1:0',
    'global.anthropic.claude-sonnet',
    '', // empty suffix: carries the marker but supplies no id
  )
  .map((suffix) => `arn:aws:bedrock:us-west-2:000000000000:${MARKER}${suffix}`);

/** A wildcard-bearing ARN (either IAM wildcard character), always invalid. */
const wildcardArn = fc.constantFrom(
  'arn:aws:bedrock:us-west-2::foundation-model/*',
  'arn:aws:bedrock:us-west-2:000000000000:inference-profile/us.anthropic.*',
  'arn:aws:bedrock:us-west-2::foundation-model/claude-?-haiku',
  '*',
);

/** One ARN token spanning every category the rules care about. */
const arnToken = fc.oneof(
  { weight: 3, arbitrary: foundationArn },
  { weight: 3, arbitrary: inferenceProfileArn },
  { weight: 1, arbitrary: wildcardArn },
);

describe('Feature: infrastructure-security', () => {
  it('Property 7: Bedrock model list (Validates: Requirements 13.3, 13.8)', () => {
    const arnsArb = fc.array(arnToken, { minLength: 0, maxLength: 6 });

    fc.assert(
      fc.property(arnsArb, (arns) => {
        const expected = reference(arns);

        if (expected.ok) {
          const result = resolveBedrock(arns);
          expect(result.modelArns).toEqual(arns);
          expect(result.inferenceProfileId).toBe(expected.inferenceProfileId);
        } else {
          let thrown: unknown;
          try {
            resolveBedrock(arns);
          } catch (error) {
            thrown = error;
          }
          expect(thrown).toBeInstanceOf(ConfigError);
          expect((thrown as ConfigError).message).toBe('SIMTJ_CONFIG_INVALID: bedrockModelArns');
        }
      }),
    );
  });
});
