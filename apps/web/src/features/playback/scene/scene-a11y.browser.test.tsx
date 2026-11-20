// axe-core over the scene legend, switches and notes (task 9.8, Requirements 17.5), in both
// locales: zero violations with `color-contrast` on.
import axe from 'axe-core';
import { cleanup, render } from '@testing-library/react';
import { buildLegend, groupVehicles } from '@simtj/playback';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { DEFAULT_SWITCHES, SceneControls } from './SceneControls';
import { SceneNotes } from './SceneNotes';
import { VehicleClassLegend } from './VehicleClassLegend';

afterEach(cleanup);

const groups = groupVehicles([
  { vehicleType: 'passenger' },
  { vehicleType: 'motorcycle' },
  { vehicleType: 'bus' },
  { vehicleType: 'truck' },
]);

describe.each(['en-US', 'es-MX'] as const satisfies readonly Locale[])('axe-core, %s', (locale) => {
  it('the legend, switches and notes have no violations (17.5)', async () => {
    render(
      <I18nProvider
        environment={{
          storage: null,
          languages: [locale],
          document: { documentElement: document.documentElement },
        }}
      >
        <MemoryRouter>
          <main>
            <SceneControls switches={DEFAULT_SWITCHES} onChange={() => undefined} />
            <SceneNotes
              model={{
                fallback: true,
                geometryInvalid: false,
                failed: null,
                roadsUnavailable: false,
                signalsUnavailable: true,
                signalFailure: 'checksum',
                signalsLoading: true,
                correlationId: '50a4ef84-8744-584e-95cf-f1a044695e5d',
              }}
            />
            <VehicleClassLegend
              rows={buildLegend(groups)}
              transit="noTransitLines"
              editorHref="/projects/p/editor"
            />
          </main>
        </MemoryRouter>
      </I18nProvider>,
    );
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: true } },
    });
    expect(
      results.violations.map(
        (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
      ),
    ).toEqual([]);
  });
});
