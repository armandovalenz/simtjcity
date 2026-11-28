/**
 * Pure planner for the Web_Distribution `Content-Security-Policy` header.
 *
 * Requirement 21.14 fixes the directive set and their order; the response
 * headers policy of the Web_Stack sets the string this function returns. The
 * dynamic origins — the API, the Cognito domain and the AWS IoT Core WSS
 * endpoint — are resolved from stack outputs and CDK context at synth and
 * passed in here. `https://api.maptiler.com` is the licensed tile provider
 * origin (ADR-010).
 *
 * A-39 widening: MapLibre styles and fonts may need extra hosts, but the
 * widening is confined to `style-src` (`extraStyleSrc`), and a configured
 * `terrainSourceUrl` origin reaches only `connect-src` and `img-src`. Nothing
 * widens `script-src`, which stays exactly `'self'`, and no directive gains
 * `'unsafe-eval'`.
 */

/** The dynamic inputs `buildCsp` folds into the fixed directive template. */
export interface CspInput {
  /** HTTPS origin of the API (`https://<apiDomainName>` or the execute-api origin). */
  apiOrigin: string;
  /** HTTPS origin of the Cognito hosted UI / custom auth domain. */
  cognitoOrigin: string;
  /** `wss://` origin of the account's AWS IoT Core endpoint. */
  iotWssOrigin: string;
  /**
   * HTTPS virtual-hosted regional origin of the Artifact_Bucket
   * (`https://<bucket>.s3.<region>.amazonaws.com`). Presigned artifact URLs are
   * fetched by the browser, so it is added to `connect-src` only. Never a
   * wildcard S3 host.
   */
  artifactOrigin: string;
  /**
   * Extra sources that widen `style-src` only (A-39). Appended after the fixed
   * `style-src` values, de-duplicated, in input order.
   */
  extraStyleSrc?: readonly string[];
  /**
   * Origin of `terrainSourceUrl` when the CDK context key is set. Added to
   * `connect-src` and `img-src` only (A-39 widening), never elsewhere.
   */
  terrainOrigin?: string;
  /**
   * Regional Cognito IdP origin (`https://cognito-idp.<region>.amazonaws.com`),
   * set only when the dev-only demo password sign-in is on (ADR-016). Added to
   * `connect-src` only.
   */
  cognitoIdpOrigin?: string;
}

/** The MapTiler tile provider origin (ADR-010), present in several directives. */
const MAPTILER_ORIGIN = 'https://api.maptiler.com';

/**
 * De-duplicate while preserving first-seen order.
 */
function dedupe(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/**
 * Build the `Content-Security-Policy` header value.
 *
 * Pure and deterministic: the output depends only on the arguments. The
 * directives appear in the fixed order of Requirement 21.14, separated by
 * `'; '`. `connect-src` gains the API, Cognito and IoT WSS origins, the
 * MapTiler origin and the terrain origin (when set), each distinct source
 * appearing once. `img-src` gains the terrain origin when set. `style-src`
 * gains `extraStyleSrc`. `form-action` gains the Cognito origin. `script-src`
 * stays exactly `'self'`.
 */
export function buildCsp(i: CspInput): string {
  const styleSrc = dedupe(["'self'", ...(i.extraStyleSrc ?? [])]);

  const imgSrc = dedupe([
    "'self'",
    'data:',
    'blob:',
    MAPTILER_ORIGIN,
    ...(i.terrainOrigin ? [i.terrainOrigin] : []),
  ]);

  const connectSrc = dedupe([
    "'self'",
    i.apiOrigin,
    i.cognitoOrigin,
    i.iotWssOrigin,
    i.artifactOrigin,
    MAPTILER_ORIGIN,
    ...(i.terrainOrigin ? [i.terrainOrigin] : []),
    ...(i.cognitoIdpOrigin ? [i.cognitoIdpOrigin] : []),
  ]);

  const formAction = dedupe(["'self'", i.cognitoOrigin]);

  const directives: Array<[string, readonly string[]]> = [
    ['default-src', ["'self'"]],
    ['script-src', ["'self'"]],
    ['worker-src', ["'self'", 'blob:']],
    ['child-src', ['blob:']],
    ['style-src', styleSrc],
    ['font-src', ["'self'"]],
    ['img-src', imgSrc],
    ['connect-src', connectSrc],
    ['frame-ancestors', ["'none'"]],
    ['object-src', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', formAction],
  ];

  return directives.map(([name, sources]) => `${name} ${sources.join(' ')}`).join('; ');
}
