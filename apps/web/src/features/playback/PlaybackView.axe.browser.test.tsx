// axe-core accessibility check of the playback view (task 22.1, requirements 10.7, 10.8): zero
// serious or critical violations, with `color-contrast` on, for a SUCCEEDED replay (stubbed
// endpoints, the real SUMO baseline chunk) and for the WebGL fallback, in both Supported_Locales.
import axe from 'axe-core';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installEventBus } from '../../shared/events/use-bus';
import type { Locale } from '../../shared/i18n/locale';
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
