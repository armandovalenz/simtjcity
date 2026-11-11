// Typed rejection of `getAccessToken()` when no session is held. `message` stays `NO_SESSION` so
// callers that match on the message (the realtime reconnect) keep working.
export const UNAUTHENTICATED_CODE = 'UNAUTHENTICATED';
export class UnauthenticatedError extends Error {
  readonly code = UNAUTHENTICATED_CODE;
  constructor() {
    super('NO_SESSION');
    this.name = 'UnauthenticatedError';
  }
}
export function isUnauthenticatedError(value: unknown): value is UnauthenticatedError {
  return (
    value instanceof UnauthenticatedError ||
    (typeof value === 'object' &&
      value !== null &&
      (value as { code?: unknown }).code === UNAUTHENTICATED_CODE)
  );
}
