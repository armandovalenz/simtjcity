import { randomUUID } from 'node:crypto';
import { UuidSchema } from '@simtj/contracts';

export const CORRELATION_HEADER = 'X-Correlation-Id';

/**
 * The correlation ID of a request (18.1): the `X-Correlation-Id` header when it
 * matches the correlationId format (a lowercase UUID), otherwise a new UUID.
 * Header names are matched case-insensitively. `generate` is injectable for tests.
 */
export function resolveCorrelationId(
  headers: Readonly<Record<string, string | undefined>> | undefined,
  generate: () => string = randomUUID,
): string {
  if (headers !== undefined) {
    for (const [name, value] of Object.entries(headers)) {
      if (name.toLowerCase() !== CORRELATION_HEADER.toLowerCase()) continue;
      const parsed = UuidSchema.safeParse(value);
      if (parsed.success) return parsed.data;
    }
  }
  return generate();
}
