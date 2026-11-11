import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHIPPED_CATALOGS, translate } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { RunStatusPanel } from './RunStatusPanel';
import {
  captureAnnouncements,
  makeRun,
  renderWithProviders,
  TEST_PROJECT_ID,
  TEST_RUN_ID,
} from './testing/render';

const tr = (locale: Locale, key: string, params?: Record<string, string>): string =>
  translate(SHIPPED_CATALOGS[locale], key as never, params);
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  cleanup();
  capture.restore();
});
const panel = <RunStatusPanel projectId={TEST_PROJECT_ID} runId={TEST_RUN_ID} />;

describe.each<Locale>(['en-US', 'es-MX'])('Stored_Run_View for a Player (%s)', (locale) => {
  it('RUNNING: stored status, why live is missing, no connection UI, no LIVE (13.3 to 13.6)', async () => {
    const view = renderWithProviders(panel, {
      role: 'simtj-player',
      locale,
      stored: makeRun('RUNNING'),
    });
    expect(await screen.findByText(tr(locale, 'realtime.storedStatus'))).toBeTruthy();
    expect(screen.getByText(tr(locale, 'realtime.status.RUNNING'))).toBeTruthy();
    expect(screen.getByText(tr(locale, 'realtime.liveUnavailableForRole'))).toBeTruthy();
    expect(screen.getByText(tr(locale, 'realtime.replayOpensWhenFinished'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: tr(locale, 'realtime.reconnect') })).toBeNull();
    expect(screen.queryByText(tr(locale, 'realtime.connectionLabel'))).toBeNull();
    expect(screen.queryByText(tr(locale, 'labels.live'))).toBeNull();
    expect(view.bus.get('labels.dataMode').realtime).toBeNull();
    expect(view.api.calls).toEqual([{ path: '/runs/{runId}', params: { runId: TEST_RUN_ID } }]);
  });

  it('SUCCEEDED: emits realtime.replayReady once and links to replay (13.7)', async () => {
    const stored = makeRun('SUCCEEDED');
    let emitted = 0;
    const view = renderWithProviders(panel, { role: 'simtj-player', locale, stored });
    view.bus.on('realtime.replayReady', () => {
      emitted += 1;
    });
    const link = await screen.findByRole('link', { name: tr(locale, 'realtime.openReplay') });
    expect(link.getAttribute('href')).toBe(
      `/projects/${TEST_PROJECT_ID}/playback?runId=${TEST_RUN_ID}`,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(emitted).toBe(1);
    expect(screen.queryByText(tr(locale, 'realtime.liveUnavailableForRole'))).toBeNull();
  });

  it('FAILED: failure copy with the correlation reference (13.8)', async () => {
    renderWithProviders(panel, { role: 'simtj-player', locale, stored: makeRun('FAILED') });
    expect(await screen.findByText(tr(locale, 'realtime.runFailed'))).toBeTruthy();
    expect(screen.getByText(tr(locale, 'realtime.failure.SUMO_ERROR'))).toBeTruthy();
    expect(screen.queryByRole('link', { name: tr(locale, 'realtime.openReplay') })).toBeNull();
  });

  it('CANCELLED: cancelled copy (13.8)', async () => {
    renderWithProviders(panel, { role: 'simtj-player', locale, stored: makeRun('CANCELLED') });
    expect(await screen.findByText(tr(locale, 'realtime.runCancelled'))).toBeTruthy();
  });
});

describe('Stored_Run_View for an allowed role with no controller (14.10)', () => {
  it('does not emit realtime.replayReady itself', async () => {
    const view = renderWithProviders(panel, {
      role: 'simtj-scenario-admin',
      stored: makeRun('SUCCEEDED'),
    });
    const emit = vi.spyOn(view.bus, 'emit');
    await screen.findByRole('link', { name: 'Open replay' });
    expect(emit).not.toHaveBeenCalled();
  });
});
