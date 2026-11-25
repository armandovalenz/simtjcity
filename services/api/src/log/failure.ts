import type { LogFields } from '../ports/logger.js';

/**
 * Sanitized cause of an unexpected failure (500 INTERNAL_ERROR). Only a closed
 * set of short identifiers is ever derived from an error. The message, stack,
 * cause chain and request data are never read, because AWS error messages carry
 * ARNs, account ids and resource names.
 */
export const FAILURE_CATEGORIES = [
  'DEPENDENCY_ACCESS_DENIED',
  'DEPENDENCY_THROTTLED',
  'DEPENDENCY_ERROR',
  'VALIDATION_INTERNAL',
  'AGENT_ERROR',
  'UNEXPECTED',
] as const;

export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];

export type FailureFields = Pick<
  LogFields,
  'failureCategory' | 'errorName' | 'awsService' | 'awsOperation' | 'httpStatusCode'
>;

interface AwsOrigin {
  readonly service: string;
  readonly operation: string;
}

/** Origin of an SDK error, recorded by `tagAwsErrors`. Keyed by identity, so the error is not mutated. */
const ORIGINS = new WeakMap<object, AwsOrigin>();

/** Identifier shape only: no dots, colons, `@` or spaces, so no ARN, email or JWT can pass. */
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

const ACCESS_DENIED_NAMES: ReadonlySet<string> = new Set([
  'AccessDeniedException',
  'AccessDenied',
  'UnauthorizedException',
  'NotAuthorizedException',
  'UnrecognizedClientException',
  'ExpiredTokenException',
  'InvalidSignatureException',
  'InvalidClientTokenId',
  'AuthFailure',
]);

const THROTTLED_NAMES: ReadonlySet<string> = new Set([
  'ThrottlingException',
  'Throttling',
  'ThrottledException',
  'ProvisionedThroughputExceededException',
  'RequestLimitExceeded',
  'TooManyRequestsException',
  'SlowDown',
]);

const VALIDATION_NAMES: ReadonlySet<string> = new Set(['StoredContractError', 'ZodError']);

function identifier(value: unknown): string | undefined {
  return typeof value === 'string' && IDENTIFIER.test(value) ? value : undefined;
}

function readName(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  return identifier((error as { name?: unknown }).name);
}

function readStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const meta = (error as { $metadata?: unknown }).$metadata;
  if (typeof meta !== 'object' || meta === null) return undefined;
  const status = (meta as { httpStatusCode?: unknown }).httpStatusCode;
  return typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599
    ? status
    : undefined;
}

function serviceOf(clientName: unknown): string | undefined {
  if (typeof clientName !== 'string') return undefined;
  return identifier(clientName.replace(/(DocumentClient|Client)$/, ''));
}

/**
 * Maps an unexpected error to the closed failure fields. Reads only `name`,
 * `$metadata.httpStatusCode` and the origin recorded by `tagAwsErrors`.
 */
export function describeFailure(error: unknown): FailureFields {
  const name = readName(error);
  const status = readStatus(error);
  const origin = typeof error === 'object' && error !== null ? ORIGINS.get(error) : undefined;
  const isSdkError =
    origin !== undefined ||
    status !== undefined ||
    (typeof error === 'object' && error !== null && '$fault' in error);

  let failureCategory: FailureCategory;
  if ((name !== undefined && ACCESS_DENIED_NAMES.has(name)) || status === 403) {
    failureCategory = 'DEPENDENCY_ACCESS_DENIED';
  } else if ((name !== undefined && THROTTLED_NAMES.has(name)) || status === 429) {
    failureCategory = 'DEPENDENCY_THROTTLED';
  } else if (isSdkError) {
    failureCategory = 'DEPENDENCY_ERROR';
  } else if (name !== undefined && VALIDATION_NAMES.has(name)) {
    failureCategory = 'VALIDATION_INTERNAL';
  } else {
    failureCategory = 'UNEXPECTED';
  }

  return {
    failureCategory,
    ...(name === undefined ? {} : { errorName: name }),
    ...(origin === undefined ? {} : { awsService: origin.service, awsOperation: origin.operation }),
    ...(status === undefined ? {} : { httpStatusCode: status }),
  };
}

interface MiddlewareClient {
  readonly middlewareStack: {
    add(
      middleware: (
        next: (args: unknown) => Promise<unknown>,
        context: { clientName?: unknown; commandName?: unknown },
      ) => (args: unknown) => Promise<unknown>,
      options: { step: 'initialize'; name: string },
    ): void;
  };
}

/**
 * Records the SDK service and command on any error a client call throws, so a
 * 500 log line can name the failing operation. Call once per client.
 */
export function tagAwsErrors(client: unknown): void {
  const stack = (client as Partial<MiddlewareClient> | null)?.middlewareStack;
  // Test doubles that are not SDK clients have no middleware stack.
  if (stack === undefined) return;
  stack.add(
    (next, context) => async (args) => {
      try {
        return await next(args);
      } catch (error) {
        const service = serviceOf(context.clientName);
        const operation = identifier(
          typeof context.commandName === 'string'
            ? context.commandName.replace(/Command$/, '')
            : undefined,
        );
        if (
          service !== undefined &&
          operation !== undefined &&
          typeof error === 'object' &&
          error !== null &&
          !ORIGINS.has(error)
        ) {
          ORIGINS.set(error, { service, operation });
        }
        throw error;
      }
    },
    { step: 'initialize', name: 'simtjFailureOrigin' },
  );
}
