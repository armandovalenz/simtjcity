// DC-53 in the shell: selected signals and map focus through the bridge, the request, the header
// chip and the trafficSignal citation.
import { parseContract, type HelperMapFocus } from '@simtj/contracts';
import { act, cleanup, render } from '@testing-library/react';
import axe from 'axe-core';
import fc from 'fast-check';
import { Profiler, useState, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, type LocaleEnvironment } from '../i18n/i18n';
import type { Locale } from '../i18n/locale';
import { citationDisplay } from './helper-citations';
import {
  HelperBridgeProvider,
  createHelperBridge,
  useHelperContext,
  type HelperBridge,
  type HelperContextValue,
} from './helper-bridge';
import { SpinFocusChip } from './SpinFocusChip';
import { CITATIONS } from './testing-citations';
import { buildChatRequest, snapshotFocus } from './use-helper-chat';
import en from '../i18n/en-US.json';
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const base = {
  projectId: 'prj-1',
  sessionId: 'session-helper-test-one',
  idempotencyKey: 'idem-helper-test-one',
  message: 'What is here?',
  locale: 'en-US' as const,
};
const env = (locale: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [locale],
  document: { documentElement: { lang: '' } as HTMLElement },
});
const chip = (bridge: HelperBridge, locale: Locale): ReactElement => (
  <I18nProvider environment={env(locale)}>
    <SpinFocusChip bridge={bridge} />
  </I18nProvider>
);
const FOCUS: HelperMapFocus = { center: [-117.0123456789, 32.5], zoom: 15.04, pitch: 44.96 };
function Register({ value }: { value: HelperContextValue }): null {
  useHelperContext(value);
  return null;
}
describe('snapshotFocus and buildChatRequest', () => {
  it('rounds center to 6 decimals and zoom/bearing/pitch to 0.1', () => {
    const f = snapshotFocus({
      center: [-117.0123456789, 32.5000004],
      zoom: 15.04,
      bearing: 10.06,
      pitch: 44.96,
    });
    expect(f).toEqual({ center: [-117.012346, 32.5], zoom: 15, bearing: 10.1, pitch: 45 });
  });
  it('drops invalid bounds but keeps the focus', () => {
    const f = snapshotFocus({ ...FOCUS, bounds: [-117, 32, -116, 33] });
    expect(f?.bounds).toBeUndefined();
    expect(f?.zoom).toBe(15);
    expect(snapshotFocus({ ...FOCUS, bounds: [-117.1, 32.4, -117.0, 32.5] })?.bounds).toBeDefined();
  });
  it('drops the focus when the center is not finite', () => {
    expect(snapshotFocus({ center: [Number.NaN, 1], zoom: 3 })).toBeNull();
  });
  it('sends signals and focus with a revision, and neither without one', () => {
    const ctx = { selectedSignalIds: ['tl1'], focus: FOCUS };
    const withRev = buildChatRequest({ ...base, context: { ...ctx, networkRevisionId: 'net-1' } });
    expect(withRev.context.selectedSignalIds).toEqual(['tl1']);
    expect(withRev.context.focus?.center).toEqual([-117.012346, 32.5]);
    expect(parseContract('HelperChatRequest', withRev).ok).toBe(true);
    const without = buildChatRequest({ ...base, context: ctx });
    expect(without.context.selectedSignalIds).toBeUndefined();
    expect(without.context.focus).toBeUndefined();
    expect(parseContract('HelperChatRequest', without).ok).toBe(true);
  });
  it('Property: any context yields a contract-valid request, never signals or focus without a revision (Validates: DC-53 request invariant)', () => {
    const ids = fc.array(fc.stringMatching(/^[A-Za-z0-9_#:-]{1,20}$/), { maxLength: 80 });
    const num = (min: number, max: number): fc.Arbitrary<number> =>
      fc.double({ min, max, noNaN: true });
    const focus = fc.record(
      {
        center: fc.tuple(num(-180, 180), num(-90, 90)),
        zoom: num(0, 24),
        bearing: num(0, 360),
        pitch: num(0, 85),
        bounds: fc.tuple(num(-180, 180), num(-90, 90), num(-180, 180), num(-90, 90)),
      },
      { requiredKeys: ['center', 'zoom'] },
    );
    fc.assert(
      fc.property(
        fc.option(fc.constant('net-1'), { nil: undefined }),
        ids,
        ids,
        ids,
        fc.option(focus, { nil: undefined }),
        (networkRevisionId, edges, junctions, signals, f) => {
          const request = buildChatRequest({
            ...base,
            context: {
              networkRevisionId,
              selectedEdgeIds: edges,
              selectedJunctionIds: junctions,
              selectedSignalIds: signals,
              focus: f,
            },
          });
          expect(parseContract('HelperChatRequest', request).ok).toBe(true);
          if (request.networkRevisionId === undefined) {
            expect(request.context.selectedSignalIds).toBeUndefined();
            expect(request.context.focus).toBeUndefined();
          }
        },
      ),
    );
  });
});
describe('bridge', () => {
  it('merges selectedSignalIds and focus', () => {
    const bridge = createHelperBridge();
    bridge.register(Symbol('a'), { selectedSignalIds: ['tl1'] });
    bridge.register(Symbol('b'), { focus: FOCUS });
    expect(bridge.snapshot()).toEqual({ selectedSignalIds: ['tl1'], focus: FOCUS });
  });
  it('100 focus updates cause no consumer re-render and the snapshot reads the latest', () => {
    const bridge = createHelperBridge();
    let commits = 0;
    let setFocus: (f: HelperMapFocus) => void = () => undefined;
    function Feature(): null {
      const [focus, set] = useState<HelperMapFocus>(FOCUS);
      setFocus = set;
      useHelperContext({ networkRevisionId: 'net-1', focus });
      return null;
    }
    render(
      <HelperBridgeProvider bridge={bridge}>
        <Profiler
          id="p"
          onRender={() => {
            commits += 1;
          }}
        >
          <Feature />
        </Profiler>
      </HelperBridgeProvider>,
    );
    const before = commits;
    for (let i = 1; i <= 100; i += 1) {
      act(() => {
        setFocus({ ...FOCUS, zoom: 10 + i / 10 });
      });
    }
    // The feature re-renders itself (it owns the state); the bridge adds no work.
    expect(commits - before).toBe(100);
    expect(bridge.snapshot().focus?.zoom).toBe(20);
  });
  it('a focus change does not re-register', () => {
    const bridge = createHelperBridge();
    const spy = vi.spyOn(bridge, 'register');
    const view = (zoom: number): ReactElement => (
      <HelperBridgeProvider bridge={bridge}>
        <Register value={{ networkRevisionId: 'net-1', focus: { ...FOCUS, zoom } }} />
      </HelperBridgeProvider>
    );
    const { rerender } = render(view(5));
    for (let z = 6; z < 106; z += 1) rerender(view(z % 24));
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
describe('SpinFocusChip', () => {
  const reg = (bridge: HelperBridge, c: HelperContextValue): void => {
    bridge.register(Symbol('s'), { networkRevisionId: 'net-1', ...c });
  };
  const ctx = {
    selectedEdgeIds: ['e1', 'e2'],
    selectedJunctionIds: ['j1'],
    selectedSignalIds: ['tl1'],
  };
  it('shows nothing without a selection or revision', () => {
    const empty = createHelperBridge();
    expect(
      render(chip(empty, 'en-US')).container.querySelector('[data-spin-focus-chip]'),
    ).toBeNull();
    cleanup();
    const noRev = createHelperBridge();
    noRev.register(Symbol('s'), ctx);
    expect(
      render(chip(noRev, 'en-US')).container.querySelector('[data-spin-focus-chip]'),
    ).toBeNull();
  });
  it.each([
    ['en-US', '2 road segments · 1 intersection · 1 signal'],
    ['es-MX', '2 tramos · 1 intersección · 1 semáforo'],
  ] as const)('%s reads "%s", aria-hidden', (locale, text) => {
    const bridge = createHelperBridge();
    reg(bridge, ctx);
    render(chip(bridge, locale));
    const el = document.querySelector('[data-spin-focus-chip]');
    expect(el?.textContent).toBe(text);
    expect(el?.getAttribute('aria-hidden')).toBe('true');
  });
  it('skips zero counts and updates at most once per second', () => {
    vi.useFakeTimers();
    const bridge = createHelperBridge();
    let n = 1;
    bridge.register(Symbol('s'), {
      networkRevisionId: 'net-1',
      get selectedSignalIds() {
        return Array.from({ length: n }, (_, i) => `tl${String(i)}`);
      },
    });
    render(chip(bridge, 'en-US'));
    const text = (): string | null =>
      document.querySelector('[data-spin-focus-chip]')?.textContent ?? null;
    expect(text()).toBe('1 signal');
    n = 3;
    act(() => {
      vi.advanceTimersByTime(900);
    });
    expect(text()).toBe('1 signal');
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(text()).toBe('3 signals');
  });
  it.each(['en-US', 'es-MX'] as const)('has no axe violations, %s', async (locale) => {
    const bridge = createHelperBridge();
    reg(bridge, ctx);
    render(<main>{chip(bridge, locale)}</main>);
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
describe('trafficSignal citation', () => {
  it('labels Traffic signal / Semáforo', () => {
    const c = CITATIONS.find((x) => x.type === 'trafficSignal');
    expect(c).toBeDefined();
    if (c === undefined) return;
    const d = citationDisplay(c);
    expect(d).toMatchObject({ key: 'helper.citationSignal', values: { id: 'tl1' } });
    expect(en.helper.citationSignal).toBe('Traffic signal {id}');
  });
});
