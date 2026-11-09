/**
 * CloudFront Function (`cloudfront-js-2.0` runtime), viewer-request event.
 *
 * Requirements 21.11 and 21.12: a viewer that requests a Navigation_Path must
 * receive the single-page app shell `/index.html`; any other path — a
 * Hashed_Asset under `/assets/`, the Runtime_Config `/config.json`, or any
 * request whose last segment carries a file extension — passes through
 * unchanged so the Web_Distribution serves the real object (or returns 404/403
 * when the Web_Bucket holds no such key).
 *
 * Navigation_Path (requirements glossary): a path whose last segment has no
 * file extension, that is not under `/assets/`, and that is not `/config.json`.
 *
 * This runtime is ECMAScript 5.1-era and has no module system: there is no
 * `module`, `exports`, `require`, `import` or `export`. The `handler` function
 * is the entry point CloudFront calls, and it must stand alone. The
 * `module.exports` block at the end is guarded by `typeof module !== 'undefined'`
 * so CloudFront never evaluates it (no `module` binding exists there) while the
 * Vitest property test, which loads this source through `node:vm`, can reach
 * `isNavigationPath` and `handler` when a `module` object is present in the
 * sandbox. The guard keeps a single source of truth: the deployed function and
 * the tested function are the same bytes.
 */

/**
 * Decide whether a request path is a Navigation_Path (a client-side route of
 * the single-page app). Pure: depends only on `uri`.
 *
 * A path is a Navigation_Path when all three hold:
 *   - its last segment has no file extension (no `.` after the final `/`), and
 *   - it is not under `/assets/`, and
 *   - it is not exactly `/config.json`.
 */
function isNavigationPath(uri) {
  // `/config.json` is the Runtime_Config object, never the SPA shell.
  if (uri === '/config.json') {
    return false;
  }

  // Hashed_Assets live under `/assets/`; serve the real object, never rewrite.
  if (uri.indexOf('/assets/') === 0) {
    return false;
  }

  // A file extension on the last segment means a concrete object, not a route.
  var lastSlash = uri.lastIndexOf('/');
  var lastSegment = lastSlash === -1 ? uri : uri.substring(lastSlash + 1);
  if (lastSegment.indexOf('.') !== -1) {
    return false;
  }

  return true;
}

/**
 * CloudFront viewer-request entry point. Rewrites the request URI to
 * `/index.html` for Navigation_Paths and returns the request unchanged for
 * everything else.
 */
function handler(event) {
  var request = event.request;
  if (isNavigationPath(request.uri)) {
    request.uri = '/index.html';
  }
  return request;
}

// Test-only shim. CloudFront's runtime has no `module` binding, so this block
// is inert there; under Node (the property test's `node:vm` sandbox) it exposes
// the functions without changing what CloudFront executes.
if (typeof module !== 'undefined') {
  module.exports = { isNavigationPath: isNavigationPath, handler: handler };
}
