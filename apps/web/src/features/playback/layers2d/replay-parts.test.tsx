// Legend, disclosure and switch tests (task 31.5, Requirements 16.11, 17.10 to 17.12, 19.1, 19.7,
// 19.8, 19.9) on the real Replay_Session and the fake map.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../../shared/events/use-bus';
import { MapProvider } from '../../../shared';
import * as announceModule from '../../../shared/a11y/announce';
import { findBannedWording } from '../../../shared/i18n/banned-wording';
import { I18nProvider } from '../../../shared/i18n/i18n';
import { FAKE_RUN_ID } from '../testing/fixtures';
import {
  FakeMap,
  renderPlayback,
  STYLE_WITH_BUILDINGS,
  type HarnessOptions,
} from '../testing/harness';
import { REPLAY_CATALOG_EN, REPLAY_CATALOG_ES, translateReplay } from '../replay/replay-catalog';
import { ReplayControls } from '../replay/ReplayControls';
import { ReplaySessionProvider } from '../replay/ReplaySessionProvider';
import { Replay2DLayer } from './Replay2DLayer';
import { ReplayDisclosure } from './ReplayDisclosure';
import { ReplayLegend } from './ReplayLegend';
import { ReplayStatusChip } from './ReplayStatusChip';
import { ViewModeSwitch } from './ViewModeSwitch';
vi.mock('../../../shared/map/maplibre', async () => {
  const { FakeMap: Fake } = await import('../testing/fake-map');
  return { createMap: (o: Record<string, unknown>) => new Fake(o), hasWebGl2: () => true };
});
beforeEach(() => {
  FakeMap.instances = [];
  FakeMap.styleLayers = STYLE_WITH_BUILDINGS;
});
afterEach(() => {
  cleanup();
  installEventBus(null);
  vi.restoreAllMocks();
});
/** The fake run has one passenger car from 25 s to 107 s: seek into it and take the 1 Hz reading. */
const seekIntoRun = async (h: { timers: { tick(): void } }): Promise<void> => {
  fireEvent.change(screen.getByRole('slider'), { target: { value: '50' } });
  await settle();
  act(() => {
    h.timers.tick();
  });
};
const settle = async (): Promise<void> => {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};
type ViewFn = NonNullable<HarnessOptions['view']>;
const view: ViewFn = (p) => (
  <ReplaySessionProvider projectId={p.projectId} runId={FAKE_RUN_ID} role={p.role} deps={p.deps}>
    <MapProvider>
      <Replay2DLayer />
    </MapProvider>
    <ReplayDisclosure />
    <ReplayLegend />
    <ReplayControls />
  </ReplaySessionProvider>
);
describe('ReplayLegend', () => {
  it('lists only the classes present with their counts; no motorcycle, no generic at 0 (17.10)', async () => {
    const h = renderPlayback({ role: 'simtj-admin', locale: 'en-US', view });
    await settle();
    await seekIntoRun(h);
    // The fake baseline has one passenger car: the legend holds exactly the car entry.
    const list = screen.getByRole('list');
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toContain('Car or taxi');
    expect(items[0]?.textContent).toContain('1 vehicles');
    expect(screen.queryByText(/otorcycle/)).toBeNull();
    expect(screen.queryByText('Other vehicle')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Vehicles on the map' })).toBeTruthy();
    // Not a live region (17.11).
    const section = list.closest('section');
    expect(section?.querySelector('[aria-live], [role="status"]')).toBeNull();
    expect(h.container).toBeTruthy();
  });
  it('uses the es-MX labels', async () => {
    const h = renderPlayback({ role: 'simtj-admin', locale: 'es-MX', view });
    await settle();
    await seekIntoRun(h);
    expect(screen.getByRole('heading', { name: 'Vehículos en el mapa' })).toBeTruthy();
    expect(screen.getByText('Automóvil o taxi')).toBeTruthy();
  });
  it('renders nothing for a run that cannot be replayed (16.1)', async () => {
    renderPlayback({
      role: 'simtj-admin',
      run: { status: 'RUNNING', resultManifestS3Key: undefined, runFingerprint: undefined },
      view,
    });
    await settle();
    expect(screen.queryByRole('list')).toBeNull();
  });
});
describe('ReplayDisclosure', () => {
  it('shows the REPLAY label and the exact disclosure in en-US (19.7)', async () => {
    renderPlayback({ role: 'simtj-admin', locale: 'en-US', view });
    await settle();
    expect(
      screen.getByText('Simulated vehicles over synthetic demand, not observed traffic.'),
    ).toBeTruthy();
    expect(screen.getByText('REPLAY')).toBeTruthy();
    expect(screen.queryByText('LIVE')).toBeNull();
  });
  it('shows the exact disclosure in es-MX', async () => {
    renderPlayback({ role: 'simtj-admin', locale: 'es-MX', view });
    await settle();
    expect(
      screen.getByText('Vehículos simulados con demanda sintética, no tráfico observado.'),
    ).toBeTruthy();
  });
  it('holds no banned wording in either locale', () => {
    for (const locale of ['en-US', 'es-MX'] as const) {
      const catalog = locale === 'en-US' ? REPLAY_CATALOG_EN : REPLAY_CATALOG_ES;
      for (const text of Object.values(catalog)) {
        expect(findBannedWording(locale, text)).toEqual([]);
      }
    }
  });
});
function Harness(p: {
  replayable?: boolean;
  disabledReason?: 'none' | 'notSucceeded';
  onChange?: (m: '2d' | '3d') => void;
  locale?: 'en-US' | 'es-MX';
}): ReactElement {
  const [mode, setMode] = useState<'2d' | '3d'>('3d');
  return (
    <I18nProvider
      environment={{
        storage: null,
        languages: [p.locale ?? 'en-US'],
        document: { documentElement: document.documentElement },
      }}
    >
      <ViewModeSwitch
        mode={mode}
        replayable={p.replayable ?? true}
        disabledReason={p.disabledReason ?? 'none'}
        onChange={(m) => {
          p.onChange?.(m);
          setMode(m);
        }}
      />
    </I18nProvider>
  );
}
describe('ViewModeSwitch', () => {
  it('is a labeled group of two pressed-state buttons in both locales (19.1)', () => {
    render(<Harness />);
    const group = screen.getByRole('group', { name: 'View mode' });
    expect(within(group).getByRole('button', { name: '3D' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(within(group).getByRole('button', { name: '2D' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    cleanup();
    render(<Harness locale="es-MX" />);
    expect(screen.getByRole('group', { name: 'Modo de vista' })).toBeTruthy();
  });
  it('disables 2D with the reason when the run did not succeed (16.11)', () => {
    const onChange = vi.fn();
    render(<Harness disabledReason="notSucceeded" onChange={onChange} />);
    const two = screen.getByRole('button', { name: '2D' });
    expect(two.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('2D replay is available after the run succeeds.')).toBeTruthy();
    fireEvent.click(two);
    expect(onChange).not.toHaveBeenCalled();
  });
  it('announces once per user action and keeps focus on the control (19.8, 19.9)', () => {
    const spy = vi.spyOn(announceModule, 'announce').mockImplementation(() => undefined);
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const two = screen.getByRole('button', { name: '2D' });
    two.focus();
    fireEvent.click(two);
    expect(onChange).toHaveBeenCalledWith('2d');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenLastCalledWith(translateReplay('en-US', 'viewAnnounce2d'));
    expect(document.activeElement).toBe(two);
    // Choosing the current mode is not an action.
    fireEvent.click(two);
    expect(spy).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '3D' }));
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenLastCalledWith(translateReplay('en-US', 'viewAnnounce3d'));
  });
});

describe('ReplayStatusChip', () => {
  const chipView: ViewFn = (p) => (
    <ReplaySessionProvider projectId={p.projectId} runId={FAKE_RUN_ID} role={p.role} deps={p.deps}>
      <MapProvider>
        <Replay2DLayer />
      </MapProvider>
      <ReplayStatusChip />
      <ReplayControls />
    </ReplaySessionProvider>
  );
  it('keeps one polite status region and says why no vehicle shows, then clears on a seek', async () => {
    renderPlayback({ role: 'simtj-admin', locale: 'en-US', view: chipView });
    await settle();
    const region = screen.getByTestId('vehicle-data-status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    // The fake run's only car exists from 25 s; the playhead starts at 0 s.
    expect(region.textContent).toBe('No vehicles at this time');
    fireEvent.change(screen.getByRole('slider'), { target: { value: '50' } });
    await settle();
    expect(region.textContent).toBe('');
  });
  it('speaks Spanish in es-MX', async () => {
    renderPlayback({ role: 'simtj-admin', locale: 'es-MX', view: chipView });
    await settle();
    expect(screen.getByTestId('vehicle-data-status').textContent).toBe(
      'No hay vehículos en este momento',
    );
  });
  it('says nothing for a run that cannot be replayed', async () => {
    renderPlayback({
      role: 'simtj-admin',
      run: { status: 'RUNNING', resultManifestS3Key: undefined, runFingerprint: undefined },
      view: chipView,
    });
    await settle();
    expect(screen.getByTestId('vehicle-data-status').textContent).toBe('');
  });
});
