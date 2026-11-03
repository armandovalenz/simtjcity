// Feature: infrastructure-security, Property 10: Only Navigation_Paths are rewritten to /index.html
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

// The CloudFront Function source is loaded the way CloudFront's
// `cloudfront-js-2.0` runtime loads it: raw bytes run through `node:vm` in a
// sandbox that has NO module system — no `module`, `exports`, `require`,
// `import` or `export`. The `module.exports` shim at the end of the file is
// guarded by `typeof module !== 'undefined'`, so in this bare sandbox it never
// executes; we reach `handler` and `isNavigationPath` by reading them straight
// out of the sandbox's global scope after the script runs, exactly the
// bindings CloudFront itself would call. This proves the deployed bytes and the
// tested bytes are one and the same.
const sourcePath = fileURLToPath(
  new URL('../../lib/web/spa-rewrite.js', import.meta.url),
);
const source = readFileSync(sourcePath, 'utf8');

const sandbox: Record<string, unknown> = {};
vm.createContext(sandbox);
// Run the source, then surface the two top-level function declarations from the
// sandbox scope onto the context object so the test can read them back. The
// sandbox deliberately has no `module` binding, so the shim stays inert.
new vm.Script(
  `${source}\nthis.__handler = handler;\nthis.__isNavigationPath = isNavigationPath;`,
  { filename: 'spa-rewrite.js' },
).runInContext(sandbox);

type CloudFrontRequest = { uri: string };
const handler = sandbox.__handler as (event: {
  request: CloudFrontRequest;
}) => CloudFrontRequest;

// Independent reference predicate for Navigation_Path, re-derived from the
// glossary definition and NOT from the function under test: a path is a
// Navigation_Path exactly when its last segment carries no file extension (no
// dot in the segment after the final slash), it is not under `/assets/`, and it
// is not exactly `/config.json`. Everything else is served as a real object.
function isNavigationPathReference(uri: string): boolean {
  if (uri === '/config.json') return false;
  if (uri.startsWith('/assets/')) return false;
  const lastSlash = uri.lastIndexOf('/');
  const lastSegment = lastSlash === -1 ? uri : uri.slice(lastSlash + 1);
  return !lastSegment.includes('.');
}

// A single path segment: names, hashed-asset-looking tokens, dotted tokens,
// empty (so trailing slashes and `//` appear), and dot-only oddities.
const segmentArb = fc.oneof(
  fc.constantFrom(
    '',
    'app',
    'editor',
    'index.html',
    'main.abcd1234.js',
    'config.json',
    'assets',
    'logo.svg',
    'v1.2',
    '.',
    '..',
    'a.b.c',
  ),
  fc.string(),
);

// Request URIs CloudFront would hand the function: always rooted at `/`, with
// the query string and percent-encoding already stripped before the function
// runs. Built from 0..5 segments so we exercise `/`, `/config.json`,
// `/assets/...`, nested routes, trailing slashes and dotted earlier segments.
const uriArb = fc
  .array(segmentArb, { maxLength: 5 })
  .map((segments) => `/${segments.join('/')}`);

// Plus the exact fixed paths that must be classified a specific way, so they are
// always exercised regardless of random sampling.
const fixedUriArb = fc.constantFrom(
  '/',
  '/config.json',
  '/assets/',
  '/assets/main.abcd1234.js',
  '/assets/nested/logo.svg',
  '/editor',
  '/scenarios/scn-1/versions/v000001',
  '/index.html',
  '/favicon.ico',
);

const requestUriArb = fc.oneof(uriArb, fixedUriArb);

describe('Feature: infrastructure-security', () => {
  it('Property 10: Only Navigation_Paths are rewritten to /index.html (Validates: Requirements 21.11, 21.12)', () => {
    fc.assert(
      fc.property(requestUriArb, (uri) => {
        // The handler mutates the request it is given, as CloudFront expects.
        const request: CloudFrontRequest = { uri };
        const result = handler({ request });

        // The handler returns the same request object it received (CloudFront
        // forwards the returned request downstream).
        expect(result).toBe(request);

        if (isNavigationPathReference(uri)) {
          // Navigation_Paths are rewritten to the SPA shell, and nothing else.
          expect(result.uri).toBe('/index.html');
        } else {
          // Every non-navigation path passes through byte-for-byte unchanged so
          // the distribution serves the real object (or returns 404/403).
          expect(result.uri).toBe(uri);
        }
      }),
    );
  });
});
