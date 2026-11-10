// A plain-JSON snapshot of a Network_Context (its maps become sorted entry lists), so a test can
// show that an operation left the context untouched.
import type { NetworkContext } from '../network-context.js';

export function contextSnapshot(ctx: NetworkContext): string {
  return JSON.stringify(ctx, (_key, value: unknown) =>
    value instanceof Map
      ? [...(value as Map<string, unknown>).entries()].sort(([a], [b]) =>
          a < b ? -1 : a > b ? 1 : 0,
        )
      : value,
  );
}
