import { FIELD_ERROR_MESSAGES, escapeReferenceToken, type FieldError } from '@simtj/contracts';

/** Keys that carry identity or role and so never come from a client (6.17). */
export const IDENTITY_FIELD_NAMES: ReadonlySet<string> = new Set([
  'ownerId',
  'createdBy',
  'userId',
  'role',
  'groups',
  'cognito:groups',
]);

const LOWER_IDENTITY_NAMES: ReadonlySet<string> = new Set(
  [...IDENTITY_FIELD_NAMES].map((n) => n.toLowerCase()),
);

export interface IdentityFieldOptions {
  /** Allowlist bodies only: `role` is allowed at `/role` of the body (6.17). */
  readonly allowRoleField?: boolean;
}

function flag(path: string): FieldError {
  return { path, code: 'UNDECLARED_PROPERTY', message: FIELD_ERROR_MESSAGES.UNDECLARED_PROPERTY };
}

/**
 * Finds identity fields in a request (6.17). Walks every object key of the body
 * at any depth (arrays included), every query key, and every header name except
 * `authorization`. Header names match case-insensitively. Paths: body keys at
 * their JSON Pointer, query keys at `/query/<key>`, headers at
 * `/headers/<lowercase name>`. Sorted by path, no duplicates.
 */
export function findIdentityFields(
  body: unknown,
  query: Readonly<Record<string, unknown>> | undefined,
  headers: Readonly<Record<string, unknown>> | undefined,
  options: IdentityFieldOptions = {},
): FieldError[] {
  const paths = new Set<string>();

  // Iterative walk: a deeply nested body must not overflow the stack.
  const stack: { value: unknown; path: string }[] = [{ value: body, path: '' }];
  while (stack.length > 0) {
    const { value, path } = stack.pop() as { value: unknown; path: string };
    if (Array.isArray(value)) {
      (value as unknown[]).forEach((item, i) => {
        stack.push({ value: item, path: `${path}/${String(i)}` });
      });
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, child] of Object.entries(value)) {
        const childPath = `${path}/${escapeReferenceToken(key)}`;
        const allowed = options.allowRoleField === true && key === 'role' && path === '';
        if (IDENTITY_FIELD_NAMES.has(key) && !allowed) paths.add(childPath);
        stack.push({ value: child, path: childPath });
      }
    }
  }

  for (const key of Object.keys(query ?? {})) {
    if (IDENTITY_FIELD_NAMES.has(key)) paths.add(`/query/${escapeReferenceToken(key)}`);
  }
  for (const name of Object.keys(headers ?? {})) {
    const lower = name.toLowerCase();
    if (lower !== 'authorization' && LOWER_IDENTITY_NAMES.has(lower)) {
      paths.add(`/headers/${escapeReferenceToken(lower)}`);
    }
  }

  return [...paths].sort().map(flag);
}
