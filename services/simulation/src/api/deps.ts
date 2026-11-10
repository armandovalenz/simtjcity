// Everything the Run_Api handlers touch: the ports of the service plus two settings. The
// handlers depend on these interfaces only (design "Package layout").
import type { Clock } from '../ports/clock.js';
import type { Db } from '../ports/db.js';
import type { EventPublisherPort } from '../ports/event-publisher.js';
import type { IdSource } from '../ports/id-source.js';
import type { Logger } from '../ports/logger.js';
import type { Metrics } from '../ports/metrics.js';
import type { ObjectStore } from '../ports/object-store.js';
import type { Sfn } from '../ports/sfn.js';
import type { LimitsCache } from './limits.js';

export interface RunApiDeps {
  readonly db: Db;
  readonly objects: ObjectStore;
  readonly sfn: Sfn;
  readonly clock: Clock;
  readonly ids: IdSource;
  readonly log: Logger;
  readonly metrics: Metrics;
  readonly events: EventPublisherPort;
  readonly limits: LimitsCache;
  /** Key for the HMAC of list continuation tokens (derived from the function environment). */
  readonly cursorSecret: string;
}
