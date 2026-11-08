// Component `pre-token` (design "Function map"): the Cognito pre token generation
// trigger, V2_0 event. It reads only `request.groupConfiguration.groupsToOverride`
// (24.1), takes one path for every `triggerSource` (24.6, 24.7), makes no network
// call and imports no AWS SDK (24.5). Its single side effect is one log line (24.8).
import { buildPreTokenResponse, type PreTokenResponse } from '../domain/pre-token.js';
import { createLogger } from '../log/logger.js';
import type { Logger } from '../ports/logger.js';

/** The subset of the V2_0 pre token generation event this handler reads and writes. */
export interface PreTokenGenerationEvent {
  readonly triggerSource?: string;
  readonly request?: {
    readonly groupConfiguration?: {
      readonly groupsToOverride?: readonly string[] | null;
    };
  };
  response?: Partial<PreTokenResponse> | Record<string, unknown>;
  // Everything else Cognito sends is returned untouched.
  readonly [key: string]: unknown;
}

let sharedLogger: Logger | undefined;

/**
 * Returns the event with `response` set to the single-Role override, or throws
 * `Error('NO_ROLE')` so Cognito fails the sign-in and issues no token (24.4).
 * The log line carries `triggerSource`, the Role or the failure category, and
 * `durationMs`; never an email, username, `sub` or token (24.8).
 */
export function preTokenGeneration(
  logger: Logger,
  now: () => number,
): (event: PreTokenGenerationEvent) => Promise<PreTokenGenerationEvent> {
  return (event) => {
    const startedAt = now();
    const triggerSource = typeof event.triggerSource === 'string' ? event.triggerSource : 'UNKNOWN';
    const result = buildPreTokenResponse(event.request?.groupConfiguration?.groupsToOverride);
    const durationMs = Math.max(0, now() - startedAt);
    if (!result.ok) {
      logger.log('warn', 'pre_token.completed', {
        triggerSource,
        errorCode: 'NO_ROLE',
        durationMs,
      });
      return Promise.reject(new Error('NO_ROLE'));
    }
    event.response = result.response;
    logger.log('info', 'pre_token.completed', { triggerSource, role: result.role, durationMs });
    return Promise.resolve(event);
  };
}

export const handler = (event: PreTokenGenerationEvent): Promise<PreTokenGenerationEvent> => {
  sharedLogger ??= createLogger();
  return preTokenGeneration(sharedLogger, () => performance.now())(event);
};
