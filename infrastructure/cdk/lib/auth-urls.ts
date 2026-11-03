/**
 * Pure planner for the Cognito Public_Client callback and logout URLs.
 *
 * Requirement 14.9: the Auth_Stack derives the callback URLs as
 * `<origin><authCallbackPath>` and the logout URLs as `<origin><authLogoutPath>`
 * for each origin in `webOrigins`. The paths come from CDK context and no literal
 * URL lives in the source. This module holds only the derivation; `loadConfig`
 * supplies the validated origins and paths.
 */

/** The derived allow-lists handed to the Cognito Public_Client. */
export interface AuthUrls {
  /** `<origin><callbackPath>` for each origin, in input order, de-duplicated. */
  callbackUrls: string[];
  /** `<origin><logoutPath>` for each origin, in input order, de-duplicated. */
  logoutUrls: string[];
}

/**
 * Derive the exact callback and logout URL allow-lists from the configured web
 * origins and the configured auth paths — the cartesian combination of each
 * origin with the single callback path and the single logout path.
 *
 * Pure and deterministic: the output depends only on the arguments. For every
 * origin `o` in input order, `callbackUrls` holds `o + callbackPath` and
 * `logoutUrls` holds `o + logoutPath`, with no other entry. Duplicate origins
 * collapse so each URL appears once, preserving first-seen order.
 */
export function deriveAuthUrls(
  origins: readonly string[],
  callbackPath: string,
  logoutPath: string,
): AuthUrls {
  const callbackUrls: string[] = [];
  const logoutUrls: string[] = [];
  const seen = new Set<string>();

  for (const origin of origins) {
    if (seen.has(origin)) continue;
    seen.add(origin);
    callbackUrls.push(origin + callbackPath);
    logoutUrls.push(origin + logoutPath);
  }

  return { callbackUrls, logoutUrls };
}
