// axe-core accessibility check of the playback view (task 22.1, requirements 10.7, 10.8): zero
// serious or critical violations, with `color-contrast` on, for a SUCCEEDED replay (stubbed
// endpoints, the real SUMO baseline chunk) and for the WebGL fallback, in both Supported_Locales.
import axe from 'axe-core';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import '../../shared/theme/theme.css';
import { installEventBus } from '../../shared/events/use-bus';
import enUS from '../../shared/i18n/en-US.json';
import esMX from '../../shared/i18n/es-MX.json';
import type { Locale } from '../../shared/i18n/locale';
import type { PlaybackKey } from './playback-key';
import { loadRealFixture, renderBrowserPlayback } from './testing/browser-harness';

const webgl = vi.hoisted(() => ({ available: true }));
vi.mock('./fallback/detect-webgl', () => ({ detectWebGL2: () => webgl.available }));

afterEach(async () => {
  cleanup();
  installEventBus(null);
  webgl.available = true;
  window.sessionStorage.clear();
  await page.viewport(1280, 800);
});

async function seriousViolations(): Promise<axe.Result[]> {
  const results = await axe.run(document.body, {
    rules: { 'color-contrast': { enabled: true } },
  });
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
}

function describeViolations(violations: readonly axe.Result[]): string {
  return violations
    .map(
      (v) =>
        `${v.id} (${v.impact ?? 'n/a'}): ${v.nodes
          .slice(0, 3)
          .map((n) => `${n.target.join(' ')} ${n.failureSummary ?? ''}`)
          .join(' | ')}`,
    )
    .join('\n');
}

const LOCALES: readonly Locale[] = ['en-US', 'es-MX'];

describe.each(LOCALES)('Feature: 3d-playback, axe-core, %s', (locale) => {
  it('a SUCCEEDED replay has no serious or critical violations (10.7)', async () => {
    const f = await loadRealFixture();
    const h = renderBrowserPlayback({ role: 'simtj-admin', fixture: f, locale });
    await screen.findByRole('slider', {}, { timeout: 30_000 });
    await waitFor(() => {
      expect(h.bus.get('labels.dataMode').playback).toBe('REPLAY');
    });
    // The map style has loaded when the attribution group is present.
    await waitFor(() => {
      expect(document.querySelector('canvas.maplibregl-canvas')).not.toBeNull();
    });
    const violations = await seriousViolations();
    expect(violations, describeViolations(violations)).toEqual([]);
  }, 60_000);

  it('the WebGL fallback has no serious or critical violations (10.8)', async () => {
    const f = await loadRealFixture();
    webgl.available = false;
    const h = renderBrowserPlayback({ role: 'simtj-admin', fixture: f, locale });
    await waitFor(() => {
      expect(h.bus.get('labels.dataMode').playback).toBe('NO_RUN');
    });
    expect(document.querySelector('canvas')).toBeNull();
    const violations = await seriousViolations();
    expect(violations, describeViolations(violations)).toEqual([]);
  }, 60_000);
});

// Camera, focus and pedestrian states (task 43.2; Requirements 10.7, 10.8, 21.5, 21.6, 23.9): zero
// serious or critical violations, including `color-contrast` on the pedestrian label and the focus ring
// on every new button, in both Supported_Locales.
// Names resolve from the shell Message_Catalog, so the test follows the reviewed copy.
const SHELL: Record<Locale, Readonly<Record<string, string>>> = {
  'en-US': enUS.playback,
  'es-MX': esMX.playback,
};
const label = (locale: Locale, key: PlaybackKey): string => {
  const value = SHELL[locale][key.slice('playback.'.length)];
  if (value === undefined) throw new Error(`missing catalog key ${key}`);
  return value;
};
const NAME_KEYS = {
  follow: 'playback.focus.followNearest',
  panLeft: 'playback.camera.panLeft',
  resume: 'playback.focus.resumeFollow',
  pedestrians: 'playback.pedestrians.toggle',
  busiest: 'playback.focus.showBusiest',
  label: 'playback.pedestrians.label',
} as const satisfies Record<string, PlaybackKey>;
const NAMES = Object.fromEntries(
  LOCALES.map((locale) => [
    locale,
    Object.fromEntries(
      Object.entries(NAME_KEYS).map(([name, key]) => [name, label(locale, key)]),
    ) as Record<keyof typeof NAME_KEYS, string>,
  ]),
) as Record<Locale, Record<keyof typeof NAME_KEYS, string>>;
async function openReplayAtBusyMinute(locale: Locale): Promise<void> {
  const f = await loadRealFixture();
  renderBrowserPlayback({ role: 'simtj-admin', fixture: f, locale });
  const slider = await screen.findByRole('slider', {}, { timeout: 30_000 });
  await waitFor(
    () => {
      expect(document.querySelector('canvas.maplibregl-canvas')).not.toBeNull();
    },
    { timeout: 30_000 },
  );
  fireEvent.change(slider, { target: { value: '2560' } });
}

async function startFollow(locale: Locale): Promise<void> {
  // The Focus_Panel mounts with the camera, once the map is ready; slow under the parallel suite.
  const follow = await screen.findByRole(
    'button',
    { name: NAMES[locale].follow },
    { timeout: 30_000 },
  );
  await waitFor(
    () => {
      fireEvent.click(follow);
      expect(screen.queryByRole('button', { name: NAMES[locale].panLeft })).not.toBeNull();
      // Following shows the stop button in place of the follow button.
      expect(screen.queryByRole('button', { name: NAMES[locale].follow })).toBeNull();
    },
    { timeout: 30_000 },
  );
}

describe.each(LOCALES)('Feature: 3d-playback, axe-core camera and pedestrians, %s', (locale) => {
  it('camera panel, presets and Show busiest area open have no serious or critical violations (21.5, 21.6)', async () => {
    await openReplayAtBusyMinute(locale);
    await screen.findByRole('button', { name: NAMES[locale].busiest }, { timeout: 30_000 });
    const violations = await seriousViolations();
    expect(violations, describeViolations(violations)).toEqual([]);
  }, 60_000);

  it('follow active has no serious or critical violations', async () => {
    await openReplayAtBusyMinute(locale);
    await startFollow(locale);
    const violations = await seriousViolations();
    expect(violations, describeViolations(violations)).toEqual([]);
  }, 60_000);

  it('follow ended with Resume follow shown has no serious or critical violations (21.22)', async () => {
    await openReplayAtBusyMinute(locale);
    await startFollow(locale);
    fireEvent.click(screen.getByRole('button', { name: NAMES[locale].panLeft }));
    await screen.findByRole('button', { name: NAMES[locale].resume });
    const violations = await seriousViolations();
    expect(violations, describeViolations(violations)).toEqual([]);
  }, 60_000);

  it('pedestrians on with the label have no serious or critical violations (23.9)', async () => {
    await openReplayAtBusyMinute(locale);
    const toggle = await screen.findByRole('button', { name: NAMES[locale].pedestrians });
    await waitFor(
      () => {
        expect((toggle as HTMLButtonElement).disabled).toBe(false);
      },
      { timeout: 30_000 },
    );
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => {
      expect(screen.getAllByText(NAMES[locale].label).length).toBeGreaterThan(0);
    });
    const violations = await seriousViolations();
    expect(violations, describeViolations(violations)).toEqual([]);
  }, 60_000);
});

// Map-first layout (3D replay makeover): the view fills the height under the shell, and the panels
// and the player bar float INSIDE the map frame. Real Chromium layout, real MapLibre, real SUMO chunk.
const VIEWPORTS = [
  [1024, 520],
  [1280, 720],
  [1440, 900],
] as const;
const box = (el: Element): DOMRect => el.getBoundingClientRect();
const inside = (inner: DOMRect, outer: DOMRect): boolean =>
  inner.left >= outer.left - 0.5 &&
  inner.right <= outer.right + 0.5 &&
  inner.top >= outer.top - 0.5 &&
  inner.bottom <= outer.bottom + 0.5;
const apart = (a: DOMRect, b: DOMRect): boolean =>
  a.right <= b.left + 0.5 ||
  b.right <= a.left + 0.5 ||
  a.bottom <= b.top + 0.5 ||
  b.bottom <= a.top + 0.5;

describe.each(VIEWPORTS)('Feature: 3d-playback, map-first layout at %i x %i', (width, height) => {
  it('has no page scroll, floats both panels and the player bar inside the frame, clear of the play button, axe clean', async () => {
    await page.viewport(width, height);
    const f = await loadRealFixture();
    window.sessionStorage.clear();
    renderBrowserPlayback({ role: 'simtj-admin', fixture: f, locale: 'en-US', shell: true });
    await screen.findByRole('slider', {}, { timeout: 30_000 });
    await waitFor(
      () => {
        expect(document.querySelector('canvas.maplibregl-canvas')).not.toBeNull();
      },
      { timeout: 30_000 },
    );
    // The Loading_Overlay (Requirement 26) covers the frame until the replay data and the models
    // are ready; the floating controls are measured, and must be reachable, once it has closed.
    await waitFor(
      () => {
        expect(screen.queryByTestId('loading-overlay')).toBeNull();
      },
      { timeout: 60_000 },
    );
    // Short viewports start with the panels collapsed; open both to measure the worst case.
    for (const name of ['Analysis and scene', 'Camera']) {
      const toggle = await screen.findByRole('button', { name });
      if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
    }
    const frame = screen.getByRole('region', { name: '3D replay map and controls' });
    const bar = screen.getByRole('group', { name: 'Playback controls' });
    const left = screen.getByRole('complementary', { name: 'Analysis and scene' });
    const right = screen.getByRole('complementary', { name: 'Camera' });
    const chips = screen.getByRole('group', { name: 'Data labels for this replay' });
    const play = screen.getByRole('button', { name: 'Play' });
    await waitFor(() => {
      expect(box(frame).height).toBeGreaterThan(200);
    });
    // No page scroll, and the shell's <main> does not scroll either.
    const root = document.documentElement;
    expect(root.scrollHeight).toBeLessThanOrEqual(root.clientHeight);
    expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
    const main = screen.getByTestId('fake-main');
    expect(main.scrollHeight).toBeLessThanOrEqual(main.clientHeight + 1);
    // The frame is the dominant surface and everything floats inside it.
    const fr = box(frame);
    expect(fr.width).toBeGreaterThan(width * 0.9);
    const rect = (r: DOMRect): string =>
      `${[r.left, r.top, r.right, r.bottom].map((n) => Math.round(n)).join(',')} in frame ${[fr.left, fr.top, fr.right, fr.bottom].map((n) => Math.round(n)).join(',')}`;
    for (const [name, el] of [
      ['bar', bar],
      ['left', left],
      ['right', right],
      ['chips', chips],
    ] as const) {
      expect(inside(box(el), fr), `${name} ${rect(box(el))}`).toBe(true);
    }
    // The panels and the chips never overlap the player bar, so never the play button.
    for (const [name, el] of [
      ['left', left],
      ['right', right],
      ['chips', chips],
    ] as const) {
      expect(apart(box(el), box(bar)), `${name} ${rect(box(el))} vs bar ${rect(box(bar))}`).toBe(
        true,
      );
    }
    // The play button is what a click at its centre reaches.
    const p = box(play);
    const top = document.elementFromPoint(p.left + p.width / 2, p.top + p.height / 2);
    expect(top === play || play.contains(top)).toBe(true);
    // The attribution stays visible: the bar clears the bottom strip it sits in.
    const attribution = document.querySelector('[role="group"][aria-label*="ttribution"]');
    if (attribution !== null) expect(apart(box(attribution), box(bar))).toBe(true);
    if (width === 1024) {
      const violations = await seriousViolations();
      expect(violations, describeViolations(violations)).toEqual([]);
    }
  }, 90_000);
});
