// Requirement 21: the panel reaches Succeeded and shows "Open replay" without a reload when the live
// events are lost or only the producers' real terminal sequence arrives. The snapshots come from the
// real controller core (fake transport and clock), published into one mounted panel.
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TEST_PROJECT_ID,
  TEST_RUN_ID,
  createHarness,
  makeRun,
  okRun,
} from '../client/testing/harness';
import { captureAnnouncements, renderWithProviders } from './testing/render';
import { RunStatusPanel } from './RunStatusPanel';

// The shared event arbitraries load the contracts test helpers, which need a Node environment; the
// harness only uses `encodeEvent` from them.
vi.mock('../model/testing/run-event-arbitraries', () => ({
  encodeEvent: (event: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(event)),
}));

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  cleanup();
  capture.restore();
});

describe('Run_Status_Panel with the real controller (Requirement 21)', () => {
  it('shows the replay link without a reload after progress 100 % and no terminal events', async () => {
    const h = createHarness();
    const view = renderWithProviders(
      <RunStatusPanel projectId={TEST_PROJECT_ID} runId={TEST_RUN_ID} />,
      {},
      capture.spoken,
    );
    const pump = (): void => {
      const s = h.snapshots.at(-1);
      if (s === undefined) return;
      act(() => {
        view.publish(s);
      });
    };
    await h.core.run({ projectId: TEST_PROJECT_ID, runId: TEST_RUN_ID });
    await h.flush();
    h.emit(0, 'events', {
      schemaVersion: '1.0.0',
      type: 'run.progress',
      eventId: 'ev-4000003',
      runId: TEST_RUN_ID,
      sequence: 4_000_003,
      occurredAt: '2026-01-01T00:00:00.000Z',
      correlationId: '11111111-2222-4333-8444-555555555555',
      status: 'RUNNING',
      progressPercent: 100,
    });
    pump();
    expect(screen.queryByRole('link', { name: 'Open replay' })).toBeNull();

    h.api.fallback = okRun(makeRun('SUCCEEDED'));
    await h.advance(5_000);
    pump();
    expect(await screen.findByRole('link', { name: 'Open replay' })).toBeTruthy();
    expect(screen.queryByText('No live updates for 30 seconds')).toBeNull();
    h.core.shutdown();
  });
});
