// Prerequisite of the `realtime.runState` guard (gap X-13). `realtime-agent` supplies
// `run-state-snapshot.ts`; this test fails naming the gap while the file is missing, and then
// checks that the bus guard accepts `null` and a valid snapshot and rejects added keys.
import { describe, expect, it } from 'vitest';
import { BUS_GUARDS } from './event-map';

const modules = import.meta.glob<Record<string, unknown>>('./run-state-snapshot.ts', {
  eager: true,
});
const snapshotModule = modules['./run-state-snapshot.ts'];

// TODO(X-13): set this to a valid snapshot of the `realtime-mqtt` Data Models when the file lands.
const VALID_SNAPSHOT = null as Record<string, unknown> | null;

describe('realtime.runState guard prerequisite', () => {
  // X-13 (owner: realtime-agent): `it.fails` keeps the suite green while the file is missing and
  // turns red the moment it lands, so this must then become a plain `it` and the guard swap follows.
  it.fails('run-state-snapshot.ts exports RunStateSnapshotSchema (gap X-13)', () => {
    expect(
      snapshotModule?.['RunStateSnapshotSchema'],
      'Missing src/shared/events/run-state-snapshot.ts (gap X-13); realtime-agent must supply it, then event-map.ts swaps z.null() for RunStateSnapshotSchema.nullable().',
    ).toBeDefined();
  });

  it.skipIf(snapshotModule === undefined)('the guard accepts null and a valid snapshot', () => {
    const guard = BUS_GUARDS['realtime.runState'];
    expect(guard(null)).toBe(true);
    expect(
      VALID_SNAPSHOT,
      'Fill VALID_SNAPSHOT from the realtime-mqtt Data Models (X-13).',
    ).not.toBeNull();
    expect(guard(VALID_SNAPSHOT)).toBe(true);
  });

  it.skipIf(snapshotModule === undefined)(
    'the guard rejects a snapshot with an added secret key',
    () => {
      expect(
        VALID_SNAPSHOT,
        'Fill VALID_SNAPSHOT from the realtime-mqtt Data Models (X-13).',
      ).not.toBeNull();
      for (const key of ['token', 'url', 'clientId', 's3Key', 'email']) {
        expect(BUS_GUARDS['realtime.runState']({ ...VALID_SNAPSHOT, [key]: 'x' })).toBe(false);
      }
    },
  );
});
