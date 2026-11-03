/** Escapes every regex metacharacter in `s` so it matches literally. */
function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Matches `value` against an IAM-style glob `pattern`.
 *
 * Only two wildcards carry meaning, exactly as in an IAM policy resource/condition:
 * - `*` matches any sequence of characters, including the empty sequence.
 * - `?` matches exactly one character.
 *
 * Every other character — including regex metacharacters such as `.`, `[`, `]`,
 * `(`, `)`, `+`, `^`, `$` — is treated as a literal. The match is a full-string
 * (anchored) match. Only `iamGlobMatch`.
 */
export function iamGlobMatch(pattern: string, value: string): boolean {
  let regex = '';
  for (const ch of pattern) {
    if (ch === '*') {
      regex += '.*';
    } else if (ch === '?') {
      regex += '.';
    } else {
      regex += escapeRegexLiteral(ch);
    }
  }
  return new RegExp(`^${regex}$`, 's').test(value);
}
