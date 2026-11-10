// Recording fakes for tests. Labeled fakes: nothing here talks to AWS or MQTT.
import type { Run, RunEvent } from '@simtj/contracts';
import type { EventPublisherPort } from '../src/ports/event-publisher.js';
import type { Logger, LogFields } from '../src/ports/logger.js';

export class RecordingPublisher implements EventPublisherPort {
  readonly events: { event: RunEvent; projectId: string }[] = [];
  failWith: Error | undefined;
  publish(event: RunEvent, scope: { projectId: string }): Promise<void> {
    if (this.failWith !== undefined) return Promise.reject(this.failWith);
    this.events.push({ event, projectId: scope.projectId });
    return Promise.resolve();
  }
}

export interface LogCall {
  readonly level: 'info' | 'warn' | 'error';
  readonly event: string;
  readonly fields: LogFields | undefined;
}

export class RecordingLogger implements Logger {
  readonly calls: LogCall[] = [];
  info(event: string, fields?: LogFields): void {
    this.calls.push({ level: 'info', event, fields });
  }
  warn(event: string, fields?: LogFields): void {
    this.calls.push({ level: 'warn', event, fields });
  }
  error(event: string, fields?: LogFields): void {
    this.calls.push({ level: 'error', event, fields });
  }
}

export const CORRELATION_ID = '11111111-2222-3333-4444-555555555555';

/** A valid CREATED run, mirroring packages/contracts/fixtures/valid/run/1.0.0/created.json. */
export function createdRun(runId: string, overrides: Partial<Run> = {}): Run {
  return {
    schemaVersion: '1.0.0',
    runId,
    projectId: 'prj-tijuana',
    scenarioId: 'scn-zonario',
    scenarioVersionId: 'v000002',
    networkRevisionId: 'net-zonario01',
    demandRevisionId: 'demand-rush01',
    seed: 42,
    durationSeconds: 600,
    status: 'CREATED',
    idempotencyKey: 'idem-0123456789abcdef',
    correlationId: CORRELATION_ID,
    createdBy: CORRELATION_ID,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

/** A valid run in `status`, with the fields the Run contract couples to that status. */
export function runWithStatus(runId: string, status: Run['status']): Run {
  return createdRun(runId, {
    status,
    ...(status === 'SUCCEEDED'
      ? {
          resultManifestS3Key: `projects/prj-tijuana/runs/${runId}/outputs/manifest.json`,
          runFingerprint: `sha256:${'a'.repeat(64)}`,
        }
      : {}),
    ...(status === 'FAILED'
      ? {
          failure: {
            category: 'SUMO_ERROR' as const,
            code: 'INTERNAL_ERROR' as const,
            message: 'The simulation failed.',
          },
        }
      : {}),
  });
}
