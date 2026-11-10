import type { IdSource } from '../../ports/id-source.js';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function base32(value: number, width: number): string {
  let rest = value;
  let out = '';
  do {
    out = (CROCKFORD[rest % 32] as string) + out;
    rest = Math.floor(rest / 32);
  } while (rest > 0);
  return out.padStart(width, '0');
}

/**
 * Deterministic ULID-shaped IDs (26 Crockford characters). The namespace fills the first ten
 * characters, so two sources with different namespaces never collide on a shared table.
 */
export class SequenceIdSource implements IdSource {
  private n = 0;
  constructor(private readonly namespace = 0) {}
  ulid(): string {
    return `${base32(this.namespace, 10)}${base32(this.n++, 16)}`;
  }
}
