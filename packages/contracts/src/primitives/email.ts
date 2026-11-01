// Email addresses (Requirements 23.27, 23.28; design RF-26). An `AllowlistUser`
// or `CreateAllowlistUserRequest` email is a lowercase address of at most
// MAX_EMAIL_LENGTH (254) characters whose local part is at most
// MAX_EMAIL_LOCAL_PART_LENGTH (64) characters, per the RFC 5321 length limits.
//
// The overall length is the `MAX_EMAIL_LENGTH` bound of `boundedString`. The
// shape and the lowercase rule are a portable pattern (no uppercase letter can
// appear, so an uppercase character is a format failure at `/email`). The local
// part length is RF-26, a `.superRefine` emitting `TOO_LONG` at the field path,
// because a bounded quantifier on the local part would make the pattern reject an
// over-long local part as a format failure, and the design fixes the code as
// `TOO_LONG` (23.28). Patterns use only portable constructs, so JavaScript and
// the Rust regex engine of pydantic-core accept the same strings.

import type { z } from 'zod';
import { MAX_EMAIL_LOCAL_PART_LENGTH } from '../constants/bounds.js';
import { boundedString } from './bounded.js';
import { addRefinementIssue } from './refinement.js';

/** A lowercase local-part character: letters, digits and the common atom symbols. */
const EMAIL_LOCAL_CHAR = "[a-z0-9!#$%&'*+/=?^_`{|}~-]";
/** A lowercase domain label: a letter or digit, then letters, digits and hyphens. */
const EMAIL_DOMAIN_LABEL = '[a-z0-9]([a-z0-9-]*[a-z0-9])?';

/**
 * Lowercase email: one or more local atoms separated by single dots, an `@`, and
 * a dotted domain of at least two labels. No uppercase letter can match, so an
 * uppercase character fails the pattern at `/email` (23.28). The local-part and
 * overall lengths are bounded separately (RF-26 and `MAX_EMAIL_LENGTH`).
 */
export const EMAIL_PATTERN = new RegExp(
  `^${EMAIL_LOCAL_CHAR}+(\\.${EMAIL_LOCAL_CHAR}+)*@${EMAIL_DOMAIN_LABEL}(\\.${EMAIL_DOMAIN_LABEL})+$`,
);

/** The local part of an email (everything before the last `@`). */
function localPart(email: string): string {
  const at = email.lastIndexOf('@');
  return at === -1 ? email : email.slice(0, at);
}

/**
 * The `email` field of `AllowlistUser` and `CreateAllowlistUserRequest`
 * (23.27, 23.28). RF-26: the local part is at most
 * `MAX_EMAIL_LOCAL_PART_LENGTH` characters, reported as `TOO_LONG` at `/email`.
 */
export const EmailSchema = boundedString('MAX_EMAIL_LENGTH', {
  pattern: EMAIL_PATTERN,
}).superRefine((value, ctx) => {
  // RF-26: a bounded quantifier would report an over-long local part as a
  // format failure, but 23.28 fixes the code as TOO_LONG.
  if (localPart(value).length > MAX_EMAIL_LOCAL_PART_LENGTH) {
    addRefinementIssue(ctx, [], { fieldCode: 'TOO_LONG' }, 'The email local part is too long.');
  }
});

export type Email = z.infer<typeof EmailSchema>;
