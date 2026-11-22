// axe-core accessibility check of the playback view (task 22.1, requirements 10.7, 10.8): zero
// serious or critical violations, with `color-contrast` on, for a SUCCEEDED replay (stubbed
// endpoints, the real SUMO baseline chunk) and for the WebGL fallback, in both Supported_Locales.
import axe from 'axe-core';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../shared/events/use-bus';
import enUS from '../../shared/i18n/en-US.json';
import esMX from '../../shared/i18n/es-MX.json';
import type { Locale } from '../../shared/i18n/locale';
import type { PlaybackKey } from './playback-key';
import { loadRealFixture, renderBrowserPlayback } from './testing/browser-harness';

const webgl = vi.hoisted(() => ({ available: true }));
vi.mock('./fallback/detect-webgl', () => ({ detectWebGL2: () => webgl.available }));

afterEach(() => {
  cleanup();
  installEventBus(null);
  webgl.available = true;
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
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(screen.getAllByText(NAMES[locale].label).length).toBeGreaterThan(0);
    });
    const violations = await seriousViolations();
    expect(violations, describeViolations(violations)).toEqual([]);
  }, 60_000);
});
