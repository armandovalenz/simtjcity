// Focus_Panel tests (task 41.9; Requirements 22.17, 22.20, 22.21, 22.22): the reason line after
// activation, the provenance, and the disabled state. The controller is a stub.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FocusTarget } from '@simtj/playback';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import type { CameraController, FocusReason } from './camera-controller';
import { FocusPanel } from './FocusPanel';

afterEach(cleanup);
const env = (language: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [language],
  document: { documentElement: document.documentElement },
});

const edgeTarget: FocusTarget = {
  kind: 'slowestEdge',
  id: 'road1',
  value: 2.345,
  unit: 'metersPerSecond',
  extent: [0, 0, 1, 1],
  center: [0.5, 0.5],
  edgeId: 'road1',
  edgeName: 'Avenida Test',
  edgeRelation: 'is',
  vehicleIds: [],
  scope: 'wholeRun',
};
const clusterTarget: FocusTarget = {
  kind: 'stoppedCluster',
  id: 'cluster:a',
  value: 4,
  unit: 'vehicles',
  extent: [0, 0, 1, 1],
  center: [0.5, 0.5],
  edgeId: 'road1',
  edgeName: 'Avenida Test',
  edgeRelation: 'near',
  vehicleIds: ['a', 'b', 'c', 'd'],
  scope: 'atSimulationTime',
};

function stub(initial: { available: boolean; reason: FocusReason | null }) {
  const state = { ...initial };
  const listeners = new Set<() => void>();
  let version = 0;
  const showBusiestArea = vi.fn();
  const refreshRanking = vi.fn();
  const controller = {
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    version: () => version,
    reason: () => state.reason,
    canShowBusiest: () => state.available,
    refreshRanking,
    showBusiestArea,
  } as unknown as CameraController;
  return {
    controller,
    showBusiestArea,
    refreshRanking,
    update(next: Partial<typeof state>) {
      Object.assign(state, next);
      version += 1;
      act(() => {
        for (const fn of [...listeners]) fn();
      });
    },
  };
}
const every = () => () => undefined;
const view = (c: CameraController, locale: Locale = 'en-US') =>
  render(
    <I18nProvider environment={env(locale)}>
      <FocusPanel
        controller={c}
        runId="run-local-42-d6864ce0"
        networkRevisionId="net-abc"
        every={every}
      />
    </I18nProvider>,
  );

describe('FocusPanel', () => {
  it('shows one native button and no reason line before activation (22.17)', () => {
    const s = stub({ available: true, reason: null });
    view(s.controller);
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Show busiest area' });
    expect(button.disabled).toBe(false);
    expect(screen.queryByText('Slowest average speed, simulated')).toBeNull();
    fireEvent.click(button);
    expect(s.showBusiestArea).toHaveBeenCalledTimes(1);
  });

  it('after an edge activation shows the reason, name, value with unit, scope and provenance (22.20)', () => {
    const s = stub({ available: true, reason: null });
    view(s.controller);
    s.update({ reason: { target: edgeTarget, key: 'focus.reason.slowest' } });
    expect(screen.getByText('Slowest average speed, simulated')).toBeTruthy();
    expect(screen.getByText('Avenida Test')).toBeTruthy();
    expect(screen.getByText('2.35 m/s')).toBeTruthy();
    expect(screen.getByText('Whole-run average, synthetic demand')).toBeTruthy();
    expect(screen.getByText('Run run-local-42-d6864ce0, network revision net-abc')).toBeTruthy();
  });

  it('for a cluster says it is the stopped-vehicle reason, near a road segment, at this time (22.20, 22.22)', () => {
    const s = stub({
      available: true,
      reason: { target: clusterTarget, key: 'focus.reason.cluster' },
    });
    view(s.controller);
    expect(
      screen.getByText('Most stopped vehicles at this simulation time, simulated'),
    ).toBeTruthy();
    expect(screen.getByText('4 stopped vehicles')).toBeTruthy();
    expect(screen.getByText('Near road segment Avenida Test')).toBeTruthy();
    expect(screen.getByText('At this simulation time')).toBeTruthy();
  });

  it('is disabled with the 22.21 text when nothing can be shown', () => {
    const s = stub({ available: false, reason: null });
    view(s.controller);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Show busiest area' }).disabled,
    ).toBe(true);
    expect(
      screen.getByText('Per-road-segment metrics are not available for this run.'),
    ).toBeTruthy();
  });

  it('renders in es-MX', () => {
    const s = stub({
      available: true,
      reason: { target: edgeTarget, key: 'focus.reason.slowest' },
    });
    view(s.controller, 'es-MX');
    expect(screen.getByRole('button', { name: 'Mostrar el área más activa' })).toBeTruthy();
    expect(screen.getByText('Velocidad promedio más baja, simulada')).toBeTruthy();
  });

  it('refreshes the ranking on open and on the injected timer, not on its own clock', () => {
    const s = stub({ available: true, reason: null });
    const fns: Array<() => void> = [];
    render(
      <I18nProvider environment={env('en-US')}>
        <FocusPanel
          controller={s.controller}
          runId="run-local-42-d6864ce0"
          networkRevisionId="net-abc"
          every={(fn) => {
            fns.push(fn);
            return () => undefined;
          }}
        />
      </I18nProvider>,
    );
    expect(s.refreshRanking).toHaveBeenCalledTimes(1);
    fns[0]?.();
    expect(s.refreshRanking).toHaveBeenCalledTimes(2);
  });
});
