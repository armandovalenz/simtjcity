// axe-core accessibility check of the Replay 2D parts (task 32.1, requirements 10.8, 10.11): the
// controls, legend, disclosure and view switch around a real blank-style map with the Vehicle_Layer_2D,
// over the committed REAL SUMO baseline (stubbed endpoints). Zero serious or critical violations, with
// `color-contrast` on, in both Supported_Locales.
import axe from 'axe-core';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MapProvider } from '../../../shared';
import { installEventBus } from '../../../shared/events/use-bus';
import type { Locale } from '../../../shared/i18n/locale';
import { ReplayControls } from '../replay/ReplayControls';
import { ReplaySessionProvider } from '../replay/ReplaySessionProvider';
import { loadRealFixture, renderBrowserPlayback, REAL_RUN_ID } from '../testing/browser-harness';
import { Replay2DLayer } from './Replay2DLayer';
import { ReplayDisclosure } from './ReplayDisclosure';
import { ReplayLegend } from './ReplayLegend';
import { ViewModeSwitch } from './ViewModeSwitch';
afterEach(() => {
  cleanup();
  installEventBus(null);
});
async function seriousViolations(): Promise<axe.Result[]> {
  const results = await axe.run(document.body, { rules: { 'color-contrast': { enabled: true } } });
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
describe.each(LOCALES)('Feature: 3d-playback, Replay 2D axe-core, %s', (locale) => {
  it('the Replay 2D page parts have no serious or critical violations (10.11)', async () => {
    const f = await loadRealFixture();
    const h = renderBrowserPlayback({
      role: 'simtj-admin',
      fixture: f,
      locale,
      view: (p) => (
        <ReplaySessionProvider
          projectId={p.projectId}
          runId={REAL_RUN_ID}
          role={p.role}
          deps={p.deps}
        >
          <div className="h-[480px] w-full">
            <MapProvider>
              <Replay2DLayer />
            </MapProvider>
          </div>
          <ReplayDisclosure />
          <ReplayLegend />
          <ReplayControls />
          <ViewModeSwitch mode="2d" replayable disabledReason="none" onChange={() => undefined} />
        </ReplaySessionProvider>
      ),
    });
    await screen.findByRole('slider', {}, { timeout: 30_000 });
    await waitFor(() => {
      expect(h.bus.get('labels.dataMode').playback).toBe('REPLAY');
    });
    await waitFor(() => {
      expect(document.querySelector('canvas.maplibregl-canvas')).not.toBeNull();
    });
    const violations = await seriousViolations();
    expect(violations, describeViolations(violations)).toEqual([]);
  }, 60_000);
});
