// Uses the LABELLED FAKE memory transport from @simtj/realtime; no real IoT Core.
import { createMemoryTransport } from '@simtj/realtime';
import { describe, expect, it } from 'vitest';
import { createRealtimeEventPublisher } from './realtime-publisher.js';

describe('createRealtimeEventPublisher', () => {
  it('rejects an invalid event and sends nothing', async () => {
    const transport = createMemoryTransport();
    const publisher = createRealtimeEventPublisher({ transport, env: 'dev', log: () => undefined });
    await expect(
      publisher.publish({ type: 'nope' } as never, { projectId: 'prj-x' }),
    ).rejects.toThrow(/EVENT_INVALID/);
    expect(transport.calls).toHaveLength(0);
  });

  it('publishes a valid event to the memory transport (LABELLED FAKE)', async () => {
    const transport = createMemoryTransport();
    const publisher = createRealtimeEventPublisher({ transport, env: 'dev', log: () => undefined });
    await publisher.publish(
      {
        schemaVersion: '1.0.0',
        eventId: 'ev-0123456789abcdef0123456789abcdef',
        runId: 'run-abc',
        type: 'run.stage',
        sequence: 1,
        occurredAt: '2026-01-01T00:00:00.000Z',
        correlationId: '11111111-1111-4111-8111-111111111111',
        fromStatus: 'QUEUED',
        toStatus: 'PREPARING',
      } as never,
      { projectId: 'prj-x' },
    );
    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0]?.topic).toContain('prj-x');
  });
});
