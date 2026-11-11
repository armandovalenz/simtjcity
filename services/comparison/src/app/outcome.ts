// Result shapes shared by the three services. A service returns either a body with a
// status or an error envelope; the handler turns both into an HTTP response and a log line.
import type { RequestLog } from './log.js';
import type { EnvelopeBody } from '../http/envelope.js';

/** Log fields a service may add to the request line. */
export type LogExtras = Partial<
  Pick<
    RequestLog,
    | 'comparisonId'
    | 'baselineRunId'
    | 'comparisonRunIds'
    | 'comparable'
    | 'comparisonKind'
    | 'failureCategory'
    | 'failedCheck'
    | 'failedRunId'
    | 'failedDemandRevisionId'
  >
>;

export type ServiceOutcome<B> =
  | { status: number; body: B; log: LogExtras }
  | { status: number; envelope: EnvelopeBody; log: LogExtras };
