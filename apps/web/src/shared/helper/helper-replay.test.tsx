// DC-52 in the shell: the replay context the Helper bridge carries, the request it builds from it,
// and the header chip that shows it. Pure logic is tested as properties; the chip and the render
// behaviour are example tests.
import {
  MAX_RUN_DURATION_SECONDS,
  parseContract,
  type HelperPlaybackContext,
} from '@simtj/contracts';
import { act, cleanup, render } from '@testing-library/react';
import axe from 'axe-core';
import fc from 'fast-check';
import { Profiler, useState, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, type LocaleEnvironment } from '../i18n/i18n';
import type { Locale } from '../i18n/locale';
import {
  HelperBridgeProvider,
  createHelperBridge,
  useHelperContext,
  type HelperBridge,
  type HelperContextValue,
} from './helper-bridge';
import { formatSimClock, SpinReplayChip } from './SpinReplayChip';
import { buildChatRequest } from './use-helper-chat';
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const base = {
  projectId: 'prj-1',
  sessionId: 'session-helper-test-one',
  idempotencyKey: 'idem-helper-test-one',
  message: 'What is happening here?',
  locale: 'en-US' as const,
};
const PLAYBACK: HelperPlaybackContext = {
  mode: 'REPLAY',
  view: '3D',
  simTimeSeconds: 751.04,
  durationSeconds: 900,
  playbackRate: 1,
  paused: false,
  layers: ['congestion', 'signals'],
};
function Register({ value }: { value: HelperContextValue }): null {
  useHelperContext(value);
  return null;
}
function env(locale: Locale): LocaleEnvironment {
  return {
    storage: null,
    languages: [locale],
    document: { documentElement: { lang: '' } as HTMLElement },
  };
}
function chip(bridge: HelperBridge, locale: Locale): ReactElement {
  return (
    <I18nProvider environment={env(locale)}>
      <SpinReplayChip bridge={bridge} />
    </I18nProvider>
  );
}
describe('buildChatRequest with a replay context', () => {
  it('sends the run and a rounded, clamped playback snapshot', () => {
    const request = buildChatRequest({
      ...base,
      context: { scenarioId: 'scn-1', runId: 'run-1', playback: PLAYBACK },
    });
    expect(request.runId).toBe('run-1');
    expect(request.context.playback?.simTimeSeconds).toBe(751);
    expect(parseContract('HelperChatRequest', request).ok).toBe(true);
    const past = buildChatRequest({
      ...base,
      context: {
        scenarioId: 'scn-1',
        runId: 'run-1',
        playback: { ...PLAYBACK, simTimeSeconds: 905.3 },
      },
    });
    expect(past.context.playback?.simTimeSeconds).toBe(900);
    const before = buildChatRequest({
      ...base,
      context: {
        scenarioId: 'scn-1',
        runId: 'run-1',
        playback: { ...PLAYBACK, simTimeSeconds: -3 },
      },
    });
    expect(before.context.playback?.simTimeSeconds).toBe(0);
  });
  it('drops runId without scenarioId, and playback without runId', () => {
    const noScenario = buildChatRequest({
      ...base,
      context: { runId: 'run-1', playback: PLAYBACK },
    });
    expect(noScenario).not.toHaveProperty('runId');
    expect(noScenario.context).not.toHaveProperty('playback');
    const noRun = buildChatRequest({
      ...base,
      context: { scenarioId: 'scn-1', playback: PLAYBACK },
    });
    expect(noRun).not.toHaveProperty('runId');
    expect(noRun.context).not.toHaveProperty('playback');
    expect(parseContract('HelperChatRequest', noRun).ok).toBe(true);
  });
  it('Property: every context gives a contract-valid request; never runId without scenarioId, never playback without runId', () => {
    const playback = fc.record({
      mode: fc.constantFrom('REPLAY', 'LIVE' as const),
      view: fc.constantFrom('2D', '3D' as const),
      durationSeconds: fc.integer({ min: 60, max: MAX_RUN_DURATION_SECONDS }),
      simTimeSeconds: fc.double({ min: -1e5, max: 1e5, noNaN: true }),
      playbackRate: fc.double({ min: 0.25, max: 16, noNaN: true }),
      paused: fc.boolean(),
      layers: fc.constant(['congestion'] as HelperPlaybackContext['layers']),
      followedVehicleId: fc.option(fc.constantFrom('veh-1', 'veh_2'), { nil: undefined }),
    });
    fc.assert(
      fc.property(
        fc.option(fc.constant('scn-1'), { nil: undefined }),
        fc.option(fc.constantFrom('v000001'), { nil: undefined }),
        fc.option(fc.constant('run-1'), { nil: undefined }),
        fc.option(playback, { nil: undefined }),
        fc.option(fc.constant('net-1'), { nil: undefined }),
        (scenarioId, scenarioVersionId, runId, pb, networkRevisionId) => {
          const clean =
            pb === undefined
              ? undefined
              : {
                  ...pb,
                  ...(pb.followedVehicleId === undefined ? { followedVehicleId: undefined } : {}),
                };
          const request = buildChatRequest({
            ...base,
            context: {
              scenarioId,
              scenarioVersionId,
              runId,
              networkRevisionId,
              playback: clean,
            },
          });
          expect(parseContract('HelperChatRequest', request).ok).toBe(true);
          if (request.runId !== undefined) expect(request.scenarioId).toBeDefined();
          if (request.context.playback !== undefined) {
            expect(request.runId).toBeDefined();
            const t = request.context.playback.simTimeSeconds;
            expect(t).toBeGreaterThanOrEqual(0);
            expect(t).toBeLessThanOrEqual(request.context.playback.durationSeconds);
            expect(Math.abs(t * 10 - Math.round(t * 10))).toBeLessThan(1e-6);
          }
        },
      ),
    );
  });
});
describe('bridge and playback ticks', () => {
  it('merges runId and playback, and a snapshot reads the latest tick', () => {
    const bridge = createHelperBridge();
    const { rerender } = render(
      <HelperBridgeProvider bridge={bridge}>
        <Register value={{ scenarioId: 'scn-1', runId: 'run-1', playback: PLAYBACK }} />
      </HelperBridgeProvider>,
    );
    expect(bridge.snapshot().runId).toBe('run-1');
    rerender(
      <HelperBridgeProvider bridge={bridge}>
        <Register
          value={{
            scenarioId: 'scn-1',
            runId: 'run-1',
            playback: { ...PLAYBACK, simTimeSeconds: 42 },
          }}
        />
      </HelperBridgeProvider>,
    );
    expect(bridge.snapshot().playback?.simTimeSeconds).toBe(42);
  });
  it('does not re-register or re-render the Helper side across 100 ticks', () => {
    const bridge = createHelperBridge();
    const register = vi.spyOn(bridge, 'register');
    const onRender = vi.fn();
    let tick: (t: number) => void = () => undefined;
    function Feature(): null {
      const [t, setT] = useState(0);
      tick = setT;
      useHelperContext({
        scenarioId: 'scn-1',
        runId: 'run-1',
        playback: { ...PLAYBACK, simTimeSeconds: t },
      });
      return null;
    }
    render(
      <HelperBridgeProvider bridge={bridge}>
        <Feature />
        <Profiler id="helper-side" onRender={onRender}>
          {chip(bridge, 'en-US')}
        </Profiler>
      </HelperBridgeProvider>,
    );
    const rendersAtMount = onRender.mock.calls.length;
    for (let t = 1; t <= 100; t += 1)
      act(() => {
        tick(t);
      });
    expect(register).toHaveBeenCalledTimes(1);
    expect(onRender.mock.calls.length).toBe(rendersAtMount);
    expect(bridge.snapshot().playback?.simTimeSeconds).toBe(100);
  });
  it('registers again when playback appears or disappears', () => {
    const bridge = createHelperBridge();
    const register = vi.spyOn(bridge, 'register');
    const { rerender } = render(
      <HelperBridgeProvider bridge={bridge}>
        <Register value={{ scenarioId: 'scn-1', runId: 'run-1' }} />
      </HelperBridgeProvider>,
    );
    rerender(
      <HelperBridgeProvider bridge={bridge}>
        <Register value={{ scenarioId: 'scn-1', runId: 'run-1', playback: PLAYBACK }} />
      </HelperBridgeProvider>,
    );
    expect(register).toHaveBeenCalledTimes(2);
    expect(bridge.snapshot().playback).toBeDefined();
  });
});
describe('formatSimClock', () => {
  it.each([
    [0, '00:00:00'],
    [751.9, '00:12:31'],
    [3661, '01:01:01'],
    [-5, '00:00:00'],
    [Number.NaN, '00:00:00'],
  ])('formats %s as %s', (seconds, expected) => {
    expect(formatSimClock(seconds)).toBe(expected);
  });
});
describe('SpinReplayChip', () => {
  const registered = (bridge: HelperBridge, playback: HelperPlaybackContext): void => {
    bridge.register(Symbol('p'), { scenarioId: 'scn-1', runId: 'run-1', playback });
  };
  it('shows nothing without a replay context', () => {
    const { container } = render(chip(createHelperBridge(), 'en-US'));
    expect(container.querySelector('[data-spin-replay-chip]')).toBeNull();
  });
  it.each([
    ['en-US', 'REPLAY', 'Replay · 3D · 00:12:31'],
    ['es-MX', 'REPLAY', 'Repetición · 3D · 00:12:31'],
    ['en-US', 'LIVE', 'LIVE · 3D · 00:12:31'],
    ['es-MX', 'LIVE', 'EN VIVO · 3D · 00:12:31'],
  ] as const)('%s %s reads "%s"', (locale, mode, text) => {
    const bridge = createHelperBridge();
    registered(bridge, { ...PLAYBACK, mode, simTimeSeconds: 751 });
    render(chip(bridge, locale));
    const el = document.querySelector('[data-spin-replay-chip]');
    expect(el?.textContent).toBe(text);
    expect(el?.getAttribute('aria-hidden')).toBe('true');
  });
  it('updates at most once per second and is not a live region', () => {
    vi.useFakeTimers();
    const bridge = createHelperBridge();
    let now = 5;
    bridge.register(Symbol('p'), {
      scenarioId: 'scn-1',
      runId: 'run-1',
      get playback() {
        return { ...PLAYBACK, simTimeSeconds: now };
      },
    });
    render(chip(bridge, 'en-US'));
    const el = (): string | null =>
      document.querySelector('[data-spin-replay-chip]')?.textContent ?? null;
    expect(el()).toBe('Replay · 3D · 00:00:05');
    now = 6;
    act(() => {
      vi.advanceTimersByTime(900);
    });
    expect(el()).toBe('Replay · 3D · 00:00:05');
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(el()).toBe('Replay · 3D · 00:00:06');
    expect(document.querySelector('[aria-live],[role="status"],[role="log"]')).toBeNull();
  });
  it.each(['en-US', 'es-MX'] as const)('has no axe violations, %s', async (locale) => {
    const bridge = createHelperBridge();
    registered(bridge, PLAYBACK);
    render(<main>{chip(bridge, locale)}</main>);
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
