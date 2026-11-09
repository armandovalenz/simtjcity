// Log scanning rules shared by the per-file hook (log-scan.setup.ts) and the
// log-scan test. Requirements 18.5, 22.11, 25.20, 29.18. Not part of the build.

/** A JWT-shaped string: three base64url segments starting with a JSON header. */
const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]*/;
const AUTHORIZATION = /authorization/i;
const SIGNATURE = /x-amz-(signature|credential|security-token)/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/;
/** A project-owned S3 key, as the deletion suite writes them. */
const PROJECT_KEY = /projects\/[a-z0-9-]+\//;

/** Display names used as fixtures. */
export const DISPLAY_NAME_FIXTURES = ['Ana Fixture Name', 'Fixture Name'] as const;

/** String values the suites send in request bodies. */
export const BODY_STRING_FIXTURES = [
  'Zona Rio',
  'Project 0',
  'Project 1',
  'Area 0',
  'Area 1',
  'Scenario 0',
  'Scenario 1',
  'Test rationale.',
  'not-the-declared-type',
  'zzUndeclared',
] as const;

export interface ScanOptions {
  /** The deletion suite: no S3 key of any kind may appear (29.18). */
  readonly forbidProjectKeys?: boolean;
}

/** Every violation found in the captured lines, as `rule: line`. */
export function findViolations(lines: readonly string[], options: ScanOptions = {}): string[] {
  const found: string[] = [];
  for (const line of lines) {
    const rules: [string, boolean][] = [
      ['JWT', JWT.test(line)],
      ['Authorization', AUTHORIZATION.test(line)],
      ['presigned signature', SIGNATURE.test(line)],
      ['email', EMAIL.test(line)],
      ['display name', DISPLAY_NAME_FIXTURES.some((n) => line.includes(n))],
      ['request body string', BODY_STRING_FIXTURES.some((s) => line.includes(s))],
      [
        'project key (deletion suite)',
        options.forbidProjectKeys === true && PROJECT_KEY.test(line),
      ],
    ];
    for (const [rule, hit] of rules) if (hit) found.push(`${rule}: ${line}`);
  }
  return found;
}
