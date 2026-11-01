// ErrorEnvelope and FieldError (Requirements 6.1–6.5, 6.7; design "Errors and
// access shapes"). Both are strict objects, so `stack`, `cause`, `exception` and
// any other undeclared property is rejected (6.5). RF-15 ties `retryable` to the
// error code table (6.3).

import { z } from 'zod';
import { boundedArray, boundedString } from '../primitives/bounded.js';
import { UuidSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { ERROR_CODES, ERROR_CODE_TABLE, FIELD_ERROR_ENTRY_CODES, type ErrorCode } from './codes.js';

/**
 * RFC 6901 JSON Pointer: empty (the whole document) or `/`-separated reference
 * tokens where `~` appears only as `~0` or `~1`. Portable constructs only.
 */
export const JSON_POINTER_PATTERN = /^(\/([^~/]|~[01])*)*$/;

export const JsonPointerSchema = boundedString('MAX_JSON_POINTER_LENGTH', {
  pattern: JSON_POINTER_PATTERN,
});

export const ErrorCodeSchema = z.enum(ERROR_CODES);

export const FieldErrorSchema = z.strictObject({
  path: JsonPointerSchema,
  code: z.enum(FIELD_ERROR_ENTRY_CODES),
  message: boundedString('MAX_MESSAGE_LENGTH'),
});

export type FieldError = z.infer<typeof FieldErrorSchema>;

/**
 * RF-15: `retryable` must equal `ERROR_CODE_TABLE[code].retryable`. `path` is the
 * path of the `retryable` field relative to the refined schema, so the
 * `DemandBuild.failure` and `ProjectDeletionRecord.failure` refinements reuse it.
 */
export function refineRetryable(
  ctx: z.RefinementCtx,
  path: readonly (string | number)[],
  code: ErrorCode,
  retryable: boolean,
): void {
  if (ERROR_CODE_TABLE[code].retryable !== retryable) {
    addRefinementIssue(
      ctx,
      path,
      { fieldCode: 'INVARIANT_VIOLATED' },
      'retryable must match the error code table for this code.',
    );
  }
}

export const ErrorEnvelopeSchema = z
  .strictObject({
    code: ErrorCodeSchema,
    message: boundedString('MAX_MESSAGE_LENGTH'),
    correlationId: UuidSchema,
    retryable: z.boolean(),
    fieldErrors: boundedArray(FieldErrorSchema, 'MAX_FIELD_ERRORS').optional(),
  })
  .superRefine((value, ctx) => {
    refineRetryable(ctx, ['retryable'], value.code, value.retryable);
  });

export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;
