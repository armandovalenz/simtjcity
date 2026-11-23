import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerController, unregisterController } from '../client/registry';
import {
  captureAnnouncements,
  makeRun,
  renderWithProviders,
  snapshotOf,
  TEST_PROJECT_ID,
  TEST_RUN_ID,
} from './testing/render';
import { RunStatusPanel } from './RunStatusPanel';
import { SHIPPED_CATALOGS, translate } from '../../../shared/i18n/i18n';

const CORRELATION = '11111111-2222-4333-8444-555555555555';
const panel = (withRun = true) => (
  <RunStatusPanel projectId={TEST_PROJECT_ID} {...(withRun ? { runId: TEST_RUN_ID } : {})} />
);
const en = (key: string, params?: Record<string, string>): string =>
  translate(SHIPPED_CATALOGS['en-US'], key as never, params);

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  cleanup();
  capture.restore();
  vi.useRealTimers();
});

describe('Run_Status_Panel: live view (14.5)', () => {
  it('renders status, progress, connection and the simulation note from the snapshot only', async () => {
    const view = renderWithProviders(panel(), {}, capture.spoken);
    await screen.findByText(en('realtime.liveNotConnected'));
    act(() => {
      view.publish(snapshotOf({ progressPercent: 40 }));
    });
    expect(await screen.findByText('Running')).toBeTruthy();
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuetext')).toBe('40%');
    expect(screen.getByText('Connected')).toBeTruthy();
    expect(screen.getByText(en('realtime.simulationOutputNote'))).toBeTruthy();
    expect(screen.queryByText('LIVE')).toBeNull();
  });

  it('claims the SIMULATED label while mounted and releases it on unmount', () => {
    const view = renderWithProviders(panel(), {});
    expect(view.bus.get('labels.simulated')).toContain('realtime');
    view.unmount();
    expect(view.bus.get('labels.simulated')).not.toContain('realtime');
  });

  it('ignores a snapshot for another run', async () => {
    const view = renderWithProviders(panel(), {});
    act(() => {
      view.publish({ ...snapshotOf(), runId: 'run-other' });
    });
    expect(await screen.findByText(en('realtime.liveNotConnected'))).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('shows "Reconnecting (attempt n of 10)" and "Last known status, not live"', () => {
    const view = renderWithProviders(panel(), {});
    act(() => {
      view.publish(snapshotOf({}, { kind: 'reconnecting', attempt: 3 }));
    });
    expect(screen.getByText('Reconnecting (attempt 3 of 10)')).toBeTruthy();
    expect(screen.getByText('Last known status, not live')).toBeTruthy();
  });

  it('shows Offline with a Reconnect button that calls the controller command', async () => {
    const reconnect = vi.fn();
    const commands = { reconnect, retryLoad: vi.fn() };
    registerController(TEST_RUN_ID, commands);
    try {
      const view = renderWithProviders(panel(), {});
      act(() => {
        view.publish(snapshotOf({}, { kind: 'offline' }));
      });
      expect(screen.getByText('Offline')).toBeTruthy();
      expect(screen.getByText('Last known status, not live')).toBeTruthy();
      await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
      expect(reconnect).toHaveBeenCalledTimes(1);
    } finally {
      unregisterController(TEST_RUN_ID, commands);
    }
  });

  it('shows no Reconnect button while connected', () => {
    const view = renderWithProviders(panel(), {});
    act(() => {
      view.publish(snapshotOf());
    });
    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
  });

  it('shows "No live updates for 30 seconds" only while stale', () => {
    const view = renderWithProviders(panel(), {});
    act(() => {
      view.publish(snapshotOf({ stale: false }));
    });
    expect(screen.queryByText('No live updates for 30 seconds')).toBeNull();
    act(() => {
      view.publish(snapshotOf({ stale: true }));
    });
    expect(screen.getByText('No live updates for 30 seconds')).toBeTruthy();
  });

  it('shows the telemetry note with the formatted vehicle count while live', () => {
    const vehicles = Array.from({ length: 1200 }, (_, i) => ({
      vehicleId: `veh${String(i)}`,
      position: [-117.0, 32.5] as [number, number],
      speedMps: 5,
      headingDeg: 90,
    })).slice(0, 200);
    const view = renderWithProviders(panel(), {});
    act(() => {
      view.publish(
        snapshotOf({ latestTelemetry: { simTimeSeconds: 10, part: 1, partCount: 1, vehicles } }),
      );
    });
    expect(
      screen.getByText(
        'Showing 200 sampled vehicles. Full results are available after the run finishes.',
      ),
    ).toBeTruthy();
  });

  it('lists warnings in sequence order', () => {
    const view = renderWithProviders(panel(), {});
    act(() => {
      view.publish(
        snapshotOf({
          warnings: [
            { sequence: 2, code: 'W', message: 'first warning' },
            { sequence: 5, code: 'W', message: 'second warning' },
          ],
        }),
      );
    });
    const items = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual(['first warning', 'second warning']);
  });

  it('hands off to replay with the verified-results copy and the Open replay link (6.3)', () => {
    const view = renderWithProviders(panel(), {});
    act(() => {
      view.publish(
        snapshotOf(
          {
            status: 'SUCCEEDED',
            phase: 'final',
            outcome: { kind: 'replayReady', projectId: TEST_PROJECT_ID },
          },
          null,
        ),
      );
    });
    expect(
      screen.getByText(
        'Live progress ended. Replay uses the verified stored results, which can differ from the live samples.',
      ),
    ).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Open replay' });
    expect(link.getAttribute('href')).toBe(
      `/projects/${TEST_PROJECT_ID}/playback?runId=${TEST_RUN_ID}`,
    );
    expect(screen.queryByText('Connection')).toBeNull();
  });

  it('shows the failure copy and the correlation reference (6.4), and no replay link', () => {
    const view = renderWithProviders(panel(), {});
    act(() => {
      view.publish(
        snapshotOf(
          {
            status: 'FAILED',
            phase: 'final',
            outcome: { kind: 'failed', failureCategory: 'SUMO_ERROR', correlationId: CORRELATION },
          },
          null,
        ),
      );
    });
    expect(screen.getByText('Run failed')).toBeTruthy();
    expect(screen.getByText(en('realtime.failure.SUMO_ERROR'))).toBeTruthy();
    expect(screen.getByText(`Reference: ${CORRELATION}`)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open replay' })).toBeNull();
  });

  it('shows "Run cancelled" (6.5)', () => {
    const view = renderWithProviders(panel(), {});
    act(() => {
      view.publish(
        snapshotOf({ status: 'CANCELLED', phase: 'final', outcome: { kind: 'cancelled' } }, null),
      );
    });
    expect(screen.getByText('Run cancelled')).toBeTruthy();
  });

  it('loadFailed shows the shared error message and Try again calls retryLoad (4.7)', async () => {
    const retryLoad = vi.fn();
    const commands = { reconnect: vi.fn(), retryLoad };
    registerController(TEST_RUN_ID, commands);
    try {
      const view = renderWithProviders(panel(), {});
      act(() => {
        view.publish(
          snapshotOf(
            {
              status: null,
              phase: 'loadFailed',
              error: { code: 'INTERNAL_ERROR', correlationId: CORRELATION, retryable: true },
            },
            null,
          ),
        );
      });
      expect(screen.getByText(`Reference: ${CORRELATION}`)).toBeTruthy();
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(retryLoad).toHaveBeenCalledTimes(1);
    } finally {
      unregisterController(TEST_RUN_ID, commands);
    }
  });
});

describe('Run_Status_Panel: allowed role without a snapshot (14.10)', () => {
  it('shows the stored status and the not-connected text, never calls a transport', async () => {
    renderWithProviders(panel(), { role: 'simtj-scenario-runner', stored: makeRun('RUNNING') });
    expect(await screen.findByText(en('realtime.liveNotConnected'))).toBeTruthy();
    expect(screen.getByText('Stored status')).toBeTruthy();
    expect(screen.getByText('Running')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
  });

  it('switches to the live view when a snapshot appears', async () => {
    const view = renderWithProviders(panel(), {});
    await screen.findByText(en('realtime.liveNotConnected'));
    act(() => {
      view.publish(snapshotOf({ progressPercent: 10 }));
    });
    expect(await screen.findByRole('progressbar')).toBeTruthy();
    expect(screen.queryByText(en('realtime.liveNotConnected'))).toBeNull();
  });

  it('without a runId shows the not-connected text and reads nothing', () => {
    const view = renderWithProviders(panel(false), {});
    expect(screen.getByText(en('realtime.liveNotConnected'))).toBeTruthy();
    expect(view.api.calls).toEqual([]);
  });
});

describe('Run_Status_Panel: announcements (10)', () => {
  it('speaks status at once, rate-limits the next non-terminal message, speaks terminal at once', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const view = renderWithProviders(panel(), {}, capture.spoken);
    act(() => {
      view.publish(snapshotOf({ status: 'PREPARING' }));
    });
    expect(capture.spoken).toEqual(['Run status: Preparing.']);
    act(() => {
      view.publish(snapshotOf({ status: 'RUNNING' }));
    });
    // Inside the 5 s window: held back.
    expect(capture.spoken).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(4_999);
    });
    expect(capture.spoken).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(capture.spoken).toEqual(['Run status: Preparing.', 'Run status: Running.']);
    act(() => {
      view.publish(
        snapshotOf(
          {
            status: 'SUCCEEDED',
            phase: 'final',
            outcome: { kind: 'replayReady', projectId: TEST_PROJECT_ID },
          },
          null,
        ),
      );
    });
    expect(capture.spoken.at(-1)).toBe('Run status: Succeeded.');
  });

  it('announces a progress milestone and a connection change', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const view = renderWithProviders(panel(), {}, capture.spoken);
    act(() => {
      view.publish(snapshotOf({ status: 'RUNNING' }));
    });
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    act(() => {
      view.publish(snapshotOf({ status: 'RUNNING', progressPercent: 30 }));
    });
    expect(capture.spoken.at(-1)).toBe('Run progress: 25 percent.');
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    act(() => {
      view.publish(snapshotOf({ status: 'RUNNING', progressPercent: 30 }, { kind: 'offline' }));
    });
    expect(capture.spoken.at(-1)).toBe('Live updates are offline.');
  });
});
