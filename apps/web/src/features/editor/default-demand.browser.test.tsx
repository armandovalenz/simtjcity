// Browser suite, task 23.6 (Requirement 27): the Default_Demand_Panel and the first scenario of a
// fresh READY study area on a real page. Keyboard only: the default demand revision is already
// selected, so a name and "Create" are enough. Real: MapLibre (WebGL2 through SwiftShader), native
// <dialog>, axe-core with color-contrast. Scripted: the Api_Client and the artifact fetch (labeled
// fakes in testing/render.tsx). The integration-owner request for the full-stack keyboard test
// (27.18, G-09) is separate; this is not an end-to-end run.
import axe from 'axe-core';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { page } from 'vitest/browser';
import { useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../../shared/theme/theme.css';
import { useMap } from '../../shared';
import { AUX_SRC } from './map/layer-ids';
import {
  AREA_ID,
  DEFAULT_DEMAND_ID,
  defaultDemandStatus,
  defaultPointerView,
  demandPointerView,
  scenario,
  scenarioVersion,
  studyArea,
  zonePointer,
} from './testing/fixtures';
import { captureAnnouncements, okResult, renderEditor } from './testing/render';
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
interface ZoneSource {
  _data?: { geojson?: { features?: Array<{ id?: string | number }> } };
}
const zoneIds = (): Array<string | number | undefined> =>
  (probed?.getSource(AUX_SRC.zones)?._data?.geojson?.features ?? []).map((f) => f.id);
interface MapLike {
  getSource(id: string): ZoneSource | undefined;
}
let probed: MapLike | null = null;
function MapProbe(): ReactElement | null {
  const { map, status } = useMap();
  useEffect(() => {
    probed = status === 'ready' ? (map as unknown as MapLike) : null;
  }, [map, status]);
  return null;
}
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  probed = null;
  capture = captureAnnouncements({ stubCanvas: false, syncFrames: false });
});
afterEach(async () => {
  cleanup();
  capture.restore();
  await page.viewport(1280, 800);
});
const REVISIONS = {
  items: [demandPointerView('demand-aaa00001'), defaultPointerView()],
  nextCursor: null,
};
async function openReadyArea(): Promise<ReturnType<typeof renderEditor>> {
  const view = renderEditor(
    {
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
  await screen.findByRole('region', { name: 'Area preparation' }, { timeout: 15_000 });
  await screen.findByText('Assumptions version', {}, { timeout: 15_000 });
  return view;
}
/** Presses Tab until `done` is true; fails after `max` presses. */
async function tabUntil(
  user: ReturnType<typeof userEvent.setup>,
  done: () => boolean,
  max = 120,
): Promise<void> {
  for (let i = 0; i < max && !done(); i += 1) await user.tab();
  expect(done()).toBe(true);
}
describe('Feature: 2d-editor default demand in a browser (Requirement 27)', () => {
  it('creates the base scenario in one keyboard step with the default demand (27.8, 27.18 local)', async () => {
    const user = userEvent.setup();
    const view = await openReadyArea();
    // The card is reached by Tab, then "Create base scenario" by Tab and Enter: no dialog.
    const region = screen.getByRole('region', { name: 'Area preparation' });
    await tabUntil(user, () => document.activeElement === region);
    await tabUntil(
      user,
      () => (document.activeElement as HTMLElement | null)?.textContent === 'Create base scenario',
    );
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(view.api.calls.filter((c) => c.id === 'scenarios.create')).toHaveLength(1);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    const sent = view.api.calls.filter((c) => c.id === 'scenarios.create')[0];
    expect(sent?.body).toEqual({
      name: 'Base scenario',
      areaId: AREA_ID,
      demandRevisionId: DEFAULT_DEMAND_ID,
    });
  });
  it('"Options" opens the dialog with the name prefilled and the default demand selected', async () => {
    const user = userEvent.setup();
    const view = await openReadyArea();
    const region = screen.getByRole('region', { name: 'Area preparation' });
    await tabUntil(user, () => document.activeElement === region);
    await tabUntil(
      user,
      () => (document.activeElement as HTMLElement | null)?.textContent === 'Options',
    );
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(document.activeElement).toBe(within(dialog).getByLabelText('Scenario name'));
    });
    expect((document.activeElement as HTMLInputElement).value).toBe('Base scenario');
    await user.keyboard('{Control>}a{/Control}Primer escenario');
    const def = within(dialog).getByRole<HTMLInputElement>('radio', {
      name: `${DEFAULT_DEMAND_ID} (synthetic, default)`,
    });
    expect(def.checked).toBe(true);
    await tabUntil(
      user,
      () => (document.activeElement as HTMLElement | null)?.textContent === 'Create',
    );
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(view.api.calls.filter((c) => c.id === 'scenarios.create')).toHaveLength(1);
    });
    const sent = view.api.calls.filter((c) => c.id === 'scenarios.create')[0];
    expect(sent?.body).toEqual({
      name: 'Primer escenario',
      areaId: AREA_ID,
      demandRevisionId: DEFAULT_DEMAND_ID,
    });
  });
  it('draws the default zones on the map and lets "Replace default demand" start a draft from them (24.3, 27.10)', async () => {
    const user = userEvent.setup();
    await openReadyArea();
    // Task 24.3: the default zones are visible without any user action, in the zone source.
    await waitFor(
      () => {
        const ids = zoneIds();
        expect(ids.length).toBeGreaterThan(0);
        expect(ids).toContain('zone-centro');
      },
      { timeout: 15_000 },
    );
    // They are listed, and the default stays uneditable: no delete or edit control on it.
    expect(screen.queryByRole('button', { name: /delete zone|edit default/i })).toBeNull();
    const replace = await screen.findByRole('button', { name: 'Replace default demand' });
    await waitFor(() => {
      expect(replace.matches(':disabled')).toBe(false);
    });
    await user.click(replace);
    await waitFor(() => {
      expect(document.activeElement?.id).toBe('ed-od-h');
    });
    // The zones are still drawn after replacing: the draft starts from the default zone set.
    expect(zoneIds().length).toBeGreaterThan(0);
  });
  it('the trips dialog fits a 1024x520 window: title, first row and Done visible, readable selects', async () => {
    const user = userEvent.setup();
    await openReadyArea();
    await page.viewport(1024, 520);
    await waitFor(() => {
      expect(window.innerHeight).toBe(520);
    });
    const replace = await screen.findByRole('button', { name: 'Replace default demand' });
    await waitFor(() => {
      expect(replace.matches(':disabled')).toBe(false);
    });
    await user.click(replace);
    const opener = await screen.findByRole('button', { name: 'Edit trips between places' });
    // The side column shows a summary, never the squeezed table.
    expect(screen.queryByRole('table', { name: 'Trips between places' })).toBeNull();
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Trips between places' });
    // A real modal: in the top layer, and the page behind is inert.
    expect(dialog.matches(':modal')).toBe(true);
    const title = within(dialog).getByRole('heading', { name: 'Trips between places' });
    const done = within(dialog).getByRole('button', { name: 'Done' });
    const firstSelect = within(dialog).getByLabelText('Row 1 origin zone');
    const box = dialog.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(box.width).toBeLessThanOrEqual(Math.min(1100, window.innerWidth * 0.95) + 1);
    expect(box.height).toBeLessThanOrEqual(window.innerHeight * 0.9 + 1);
    const t = title.getBoundingClientRect();
    const d = done.getBoundingClientRect();
    const f = firstSelect.getBoundingClientRect();
    expect(t.top).toBeGreaterThanOrEqual(box.top);
    expect(d.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(d.bottom).toBeLessThanOrEqual(box.bottom);
    // The first row sits between the header and the footer, not under either.
    expect(f.top).toBeGreaterThanOrEqual(t.bottom);
    expect(f.bottom).toBeLessThanOrEqual(d.top);
    // Rows are readable: the select shows a full place name, not a squeezed box.
    expect(f.width).toBeGreaterThanOrEqual(160);
    expect(
      within(dialog).getByLabelText('Row 1 destination zone').getBoundingClientRect().width,
    ).toBeGreaterThanOrEqual(160);
    // Real focus rules: focus is inside, Tab stays inside, Escape closes and returns to the opener.
    expect(dialog.contains(document.activeElement)).toBe(true);
    for (let i = 0; i < 60; i += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Trips between places' })).toBeNull();
    });
    expect(document.activeElement).toBe(opener);
  });
  it('the entrances dialog fits a 1024x520 window: each road name and its choice share one row', async () => {
    const user = userEvent.setup();
    await openReadyArea();
    await page.viewport(1024, 520);
    await waitFor(() => {
      expect(window.innerHeight).toBe(520);
    });
    const step = await screen.findByRole('button', { name: /^3\. / });
    if (step.getAttribute('aria-expanded') !== 'true') await user.click(step);
    const [opener] = await screen.findAllByRole('button', {
      name: /^(Edit|View) entrances and exits$/,
    });
    // The side column shows the summary line, never a stack of radios.
    expect(screen.queryAllByRole('radio', { name: 'Enter' })).toHaveLength(0);
    await user.click(opener as HTMLElement);
    const dialog = await screen.findByRole('dialog', { name: 'Entrances and exits' });
    expect(dialog.matches(':modal')).toBe(true);
    const box = dialog.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    expect(box.height).toBeLessThanOrEqual(window.innerHeight * 0.9 + 1);
    const done = within(dialog).getByRole('button', { name: 'Done' });
    expect(done.getBoundingClientRect().bottom).toBeLessThanOrEqual(box.bottom);
    const groups = within(dialog).getAllByRole('radiogroup');
    expect(groups.length).toBeGreaterThan(0);
    const group = groups[0] as HTMLElement;
    const row = group.closest('tr');
    const link = row?.querySelector('button') ?? null;
    expect(link).not.toBeNull();
    const g = group.getBoundingClientRect();
    const l = (link as HTMLElement).getBoundingClientRect();
    // One line: the road name overlaps the choice vertically, and the four segments sit side by side.
    expect(l.top).toBeLessThan(g.bottom);
    expect(l.bottom).toBeGreaterThan(g.top);
    expect(l.right).toBeLessThanOrEqual(g.left + 1);
    const tops = Array.from(group.querySelectorAll('label')).map(
      (el) => el.getBoundingClientRect().top,
    );
    expect(tops).toHaveLength(4);
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Entrances and exits' })).toBeNull();
    });
    expect(document.activeElement).toBe(opener);
  });
  it('axe with color-contrast finds nothing in the READY panel or the dialog (AA)', async () => {
    const user = userEvent.setup();
    await openReadyArea();
    const run = async (root: Element): Promise<void> => {
      const results = await axe.run(root, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      });
      expect(
        results.violations.map(
          (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
        ),
      ).toEqual([]);
    };
    await run(screen.getByRole('region', { name: 'Area preparation' }));
    await user.click(screen.getByRole('button', { name: 'Options' }));
    await run(await screen.findByRole('dialog'));
  });
  it('a poll that turns the default demand READY fills the zones and enables creation without a reload', async () => {
    const user = userEvent.setup();
    let areaReads = 0;
    const view = renderEditor(
      {
        config: { tileStyleUrl: STYLE_URL },
        polyfillDialog: false,
        mapChildren: <MapProbe />,
        query: `areaId=${AREA_ID}`,
        scene: {
          override: {
            'areas.get': () => {
              areaReads += 1;
              return okResult(
                studyArea({
                  defaultDemand: defaultDemandStatus(areaReads === 1 ? 'BUILDING' : 'READY'),
                }),
              );
            },
            // The zone set does not exist while the default demand builds.
            'zoneSets.list': () =>
              okResult({ items: areaReads >= 2 ? [zonePointer()] : [], nextCursor: null }),
            'demandRevisions.list': () => okResult(REVISIONS),
            'scenarios.create': () =>
              okResult({ scenario: scenario('v000001'), version: scenarioVersion('v000001') }, 201),
          },
        },
      },
      capture.spoken,
    );
    await screen.findByRole('region', { name: 'Area preparation' }, { timeout: 15_000 });
    await waitFor(
      () => {
        expect(probed).not.toBeNull();
      },
      { timeout: 15_000 },
    );
    const mapBefore = probed;
    expect(zoneIds()).toEqual([]);
    await screen.findByText('Assumptions version', {}, { timeout: 20_000 });
    await waitFor(
      () => {
        expect(zoneIds().length).toBeGreaterThan(0);
      },
      { timeout: 15_000 },
    );
    expect(probed).toBe(mapBefore);
    const button = await screen.findByRole('button', { name: 'Create base scenario' });
    await waitFor(
      () => {
        expect((button as HTMLButtonElement).disabled).toBe(false);
      },
      {
        timeout: 15_000,
      },
    );
    await user.click(button);
    await waitFor(() => {
      expect(view.api.calls.filter((c) => c.id === 'scenarios.create')).toHaveLength(1);
    });
    expect(view.api.calls.filter((c) => c.id === 'scenarios.create')[0]?.body).toEqual({
      name: 'Base scenario',
      areaId: AREA_ID,
      demandRevisionId: DEFAULT_DEMAND_ID,
    });
  });
});
