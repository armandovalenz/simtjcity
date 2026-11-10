// Feature: web-shell-auth, Property 5: Return targets stay same-origin and relative
// Validates: Requirements 3.2, 3.3
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_RETURN_TARGET, PUBLIC_ROUTES, sanitizeReturnTarget } from './return-target';

const ORIGIN = 'https://app.example.invalid';

const hostile = fc.constantFrom(
  '//evil.example/x',
  '/\\evil.example',
  '\\\\evil.example',
  'javascript:alert(1)',
  'data:text/html,x',
  'https://evil.example/projects',
  `${ORIGIN}/projects`,
  `${ORIGIN}//evil.example`,
  '/a\nb',
  '/a\tb',
  '/.//evil.example',
  '/https://evil.example',
  '/sign-in',
  '/auth/callback',
  '/signed-out',
  '/sign-in?x=1',
  '',
  '   ',
);

const pathPart = fc.stringMatching(/^[a-z0-9-]{1,10}$/);
const relative = fc
  .tuple(
    fc.array(pathPart, { minLength: 1, maxLength: 4 }),
    fc.option(fc.stringMatching(/^[a-z]{1,5}=[a-z0-9]{1,5}$/), { nil: null }),
  )
  .map(([segments, query]) => `/${segments.join('/')}${query === null ? '' : `?${query}`}`);

// Valid same-origin paths that only look hostile: encoded slashes and a URL in the query.
const lookalikes = fc.constantFrom('/%2F%2Fevil.example', '/redirect?next=https://evil.example');

const anyInput = fc.oneof(
  fc.string(),
  fc.string({ unit: 'binary' }),
  hostile,
  relative,
  lookalikes,
);

describe('Property 5: Return targets stay same-origin and relative', () => {
  it('returns /projects or a same-origin relative non-public path', () => {
    fc.assert(
      fc.property(anyInput, (raw) => {
        const result = sanitizeReturnTarget(raw, ORIGIN);
        if (result === DEFAULT_RETURN_TARGET) return;
        expect(result.startsWith('/')).toBe(true);
        expect(result.startsWith('//')).toBe(false);
        expect(result).not.toContain('\\');
        const url = new URL(result, ORIGIN);
        expect(url.origin).toBe(ORIGIN);
        expect(PUBLIC_ROUTES).not.toContain(url.pathname);
      }),
    );
  });

  it('rejects every hostile example', () => {
    fc.assert(
      fc.property(hostile, (raw) => {
        expect(sanitizeReturnTarget(raw, ORIGIN)).toBe(DEFAULT_RETURN_TARGET);
      }),
    );
  });

  it('returns a valid same-origin relative path unchanged', () => {
    fc.assert(
      fc.property(relative, (raw) => {
        fc.pre(!PUBLIC_ROUTES.includes(raw.split('?', 1)[0] ?? raw));
        expect(sanitizeReturnTarget(raw, ORIGIN)).toBe(raw);
      }),
    );
  });

  it('treats null as the default', () => {
    expect(sanitizeReturnTarget(null, ORIGIN)).toBe('/projects');
  });
});
