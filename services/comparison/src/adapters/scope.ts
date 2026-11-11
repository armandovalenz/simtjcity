// The per-invocation abort signal. The handler sets it at the start of each invocation
// (remaining time minus one second); adapters read it on every call. A Lambda container
// runs one invocation at a time, so one holder per container is enough.
export interface RequestScope {
  signal: AbortSignal | undefined;
}
export function createRequestScope(): RequestScope {
  return { signal: undefined };
}
