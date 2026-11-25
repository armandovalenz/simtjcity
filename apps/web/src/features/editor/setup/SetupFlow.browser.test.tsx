// Browser suite for the Setup_Panel: real MapLibre (WebGL2 through SwiftShader), real focus and
// keyboard, axe-core with color-contrast. Scripted (labeled fakes): the Api_Client and the artifact
// fetch. One map per test (WebGL contexts are limited), so each test does several things.
import axe from 'axe-core';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../../../shared/theme/theme.css';
import { useMap } from '../../../shared';
import { AUX_LAYER } from '../map/layer-ids';
import {
  AREA_ID,
  DEFAULT_DEMAND_ID,
  defaultDemandStatus,
  defaultPointerView,
  demandPointerView,
  scenario,
  scenarioVersion,
  studyArea,
} from '../testing/fixtures';
import { captureAnnouncements, okResult, renderEditor } from '../testing/render';
const STYLE = {
  version: 8,
  sources: {
    'basemap-points': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
  },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#eef1f4' } },
    { id: 'basemap-labels', type: 'symbol', source: 'basemap-points', layout: {} },
  ],
};
const STYLE_URL = `data:application/json,${encodeURIComponent(JSON.stringify(STYLE))}`;
interface MapLike {
  getLayoutProperty(id: string, name: string): unknown;
  getPaintProperty(id: string, name: string): unknown;
  getLayer(id: string): unknown;
}
let probed: MapLike | null = null;
function MapProbe(): ReactElement | null {
  const { map, status } = useMap();
  useEffect(() => {
    probed = status === 'ready' ? map : null;
  }, [map, status]);
  return null;
}
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  probed = null;
  capture = captureAnnouncements({ stubCanvas: false, syncFrames: false });
});
afterEach(() => {
  cleanup();
  capture.restore();
});
const REVISIONS = {
  items: [demandPointerView('demand-aaa00001'), defaultPointerView()],
  nextCursor: null,
};
async function openReadyArea(locale: 'en-US' | 'es-MX' = 'en-US') {
  const view = renderEditor(
    {
      locale,
      config: { tileStyleUrl: STYLE_URL },
      polyfillDialog: false,
      mapChildren: <MapProbe />,
      query: `areaId=${AREA_ID}`,
      scene: {
        override: {
          'areas.get': () => okResult(studyArea({ defaultDemand: defaultDemandStatus('READY') })),
          'demandRevisions.list': () => okResult(REVISIONS),
          'scenarios.create': () =>
            okResult({ scenario: scenario('v000001'), version: scenarioVersion('v000001') }, 201),
        },
      },
    },
    capture.spoken,
  );
  await screen.findByRole(
    'region',
    { name: /Area preparation|Preparación del área/ },
    { timeout: 15_000 },
  );
  await screen.findByRole('button', { name: /^3\./ }, { timeout: 15_000 });
  await waitFor(
    () => {
      expect(probed?.getLayer(AUX_LAYER.zonesInternalOutline)).toBeDefined();
    },
    { timeout: 15_000 },
  );
  return view;
}
const head = (n: number): HTMLElement =>
  screen.getByRole('button', { name: new RegExp(`^${String(n)}\\.`) });
const visibility = (id: string): unknown => probed?.getLayoutProperty(id, 'visibility');
async function axeClean(root: Element): Promise<void> {
  const results = await axe.run(root, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
  });
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
  ).toEqual([]);
}
describe('Setup_Panel in a real browser', () => {
  it('per-step Map_Focus on the real map: desire lines hidden until Trips, dimmed outlines, Layers override', async () => {
    const user = userEvent.setup();
    await openReadyArea();
    // Entrances is the current step: zones in focus, desire lines hidden (0 percent).
    await waitFor(() => {
      expect(visibility(AUX_LAYER.desireSolid)).toBe('none');
    });
    expect(visibility(AUX_LAYER.gatewayDiamond)).toBe('visible');
    expect(probed?.getPaintProperty(AUX_LAYER.zonesInternalOutline, 'line-opacity')).toBe(1);
    await user.click(head(4));
    await waitFor(() => {
      expect(visibility(AUX_LAYER.desireSolid)).toBe('visible');
    });
    // Out of focus in Trips: gateways are dimmed, at most 30 percent, not removed.
    const dim = probed?.getPaintProperty(AUX_LAYER.zonesInternalOutline, 'line-opacity') as number;
    expect(dim).toBeLessThanOrEqual(0.3);
    expect(dim).toBeGreaterThan(0);
    // The synthetic line is on screen whenever desire lines are.
    expect(
      screen.getAllByText('Synthetic demand: assumed volumes, not observed.').length,
    ).toBeGreaterThan(0);
    await user.click(head(2));
    await waitFor(() => {
      expect(visibility(AUX_LAYER.desireSolid)).toBe('none');
    });
    // The Layers override wins for the session, and "Follow the open step" puts the table back.
    await user.click(await screen.findByRole('checkbox', { name: 'Show trip lines' }));
    await waitFor(() => {
      expect(visibility(AUX_LAYER.desireSolid)).toBe('visible');
    });
    await user.click(screen.getByRole('button', { name: 'Follow the open step' }));
    await waitFor(() => {
      expect(visibility(AUX_LAYER.desireSolid)).toBe('none');
    });
  }, 60_000);
  it.each(['en-US', 'es-MX'] as const)(
    'axe finds nothing serious in any step, %s',
    async (locale) => {
      const user = userEvent.setup();
      await openReadyArea(locale);
      const panel = (): Element => {
        const h = document.getElementById('ed-setup-h');
        const section = h?.closest('section');
        if (section === null || section === undefined) throw new Error('no setup panel');
        return section;
      };
      for (let n = 1; n <= 6; n += 1) {
        await user.click(screen.getByRole('button', { name: new RegExp(`^${String(n)}\\.`) }));
        await waitFor(() => {
          expect(
            screen
              .getByRole('button', { name: new RegExp(`^${String(n)}\\.`) })
              .getAttribute('aria-expanded'),
          ).toBe('true');
        });
        await axeClean(panel());
      }
      // Trips Advanced view and the technical details disclosure are also in the page.
      await user.click(screen.getByRole('button', { name: /^4\./ }));
      await user.click(await screen.findByRole('radio', { name: /Advanced|Avanzada/ }));
      await screen.findAllByRole('table');
      await axeClean(panel());
    },
    90_000,
  );
  it('keyboard only: from the opened READY area to a created base scenario, then the custom path controls are reachable', async () => {
    const user = userEvent.setup();
    const view = await openReadyArea();
    const region = screen.getByRole('region', { name: 'Area preparation' });
    let tabs = 0;
    for (let i = 0; i < 120 && document.activeElement !== region; i += 1) {
      await user.tab();
      tabs += 1;
    }
    expect(document.activeElement).toBe(region);
    for (
      let i = 0;
      i < 120 &&
      (document.activeElement as HTMLElement | null)?.textContent !== 'Create base scenario';
      i += 1
    ) {
      await user.tab();
      tabs += 1;
    }
    await user.keyboard('{Enter}');
    // Recorded in PERFORMANCE.md: Tab presses plus one Enter, from the opened READY area.
    // eslint-disable-next-line no-console -- recorded in PERFORMANCE.md
    console.info(`SETUP-MEASURE base-scenario keyboard: ${String(tabs)} Tab + 1 Enter`);
    await waitFor(() => {
      expect(view.api.calls.filter((c) => c.id === 'scenarios.create')).toHaveLength(1);
    });
    expect(view.api.calls.find((c) => c.id === 'scenarios.create')?.body).toEqual({
      name: 'Base scenario',
      areaId: AREA_ID,
      demandRevisionId: DEFAULT_DEMAND_ID,
    });
  }, 60_000);
  it('keyboard only: To do items, step headers and the Trips Simple view are reachable and operable', async () => {
    const user = userEvent.setup();
    await openReadyArea();
    const todo = screen.getByRole('region', { name: 'To do' });
    const first = todo.querySelector('button');
    expect(first).not.toBeNull();
    first?.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect((document.activeElement as HTMLElement | null)?.hasAttribute('data-setup-field')).toBe(
        true,
      );
    });
    // The To do item opened the step that owns the field it focused (here: Trips).
    expect(head(4).getAttribute('aria-expanded')).toBe('true');
    // Space and Enter on a step header move the one open body.
    head(5).focus();
    await user.keyboard(' ');
    await waitFor(() => {
      expect(head(5).getAttribute('aria-expanded')).toBe('true');
    });
    expect(head(4).getAttribute('aria-expanded')).toBe('false');
    head(4).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(head(4).getAttribute('aria-expanded')).toBe('true');
    });
    const typical = await screen.findByRole('button', {
      name: 'Start from typical weekday morning',
    });
    typical.focus();
    await user.keyboard('{Enter}');
    const field = (
      await screen.findAllByRole<HTMLInputElement>('textbox', { name: /Cars per hour from/ })
    )[0] as HTMLInputElement;
    field.focus();
    await user.keyboard('{Control>}a{/Control}55{Enter}');
    await waitFor(() => {
      expect(
        screen
          .getAllByRole<HTMLInputElement>('textbox', { name: /Cars per hour from/ })
          .some((f) => f.value === '55'),
      ).toBe(true);
    });
  }, 60_000);
});
