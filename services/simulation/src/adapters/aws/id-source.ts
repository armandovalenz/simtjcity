import { ulid } from 'ulid';
import type { IdSource } from '../../ports/id-source.js';

/** ULIDs for run IDs. */
export class UlidIdSource implements IdSource {
  ulid(): string {
    return ulid();
  }
}
