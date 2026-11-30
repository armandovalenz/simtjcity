// Task 19.3: the accessibility text twins and axe-core in jsdom (every rule except color-contrast,
// which needs layout and runs in the browser suite). Fails on any `serious` or `critical`
// violation. Views: the editor over the Zona Río reference network, Read_Only_Mode, the
// Study_Area_Selector, the Zone_Drawing_Tool with the Vertex_List_Editor, the trips summary, the
// Desire_Line_Table and the Proposal_Review_Panel. Scripted Api_Client and fetch (labeled fakes).
import { readFileSync } from 'node:fs';
import { parseContract } from '@simtj/contracts';
import { RoadsFeatureCollectionSchema } from '@simtj/geospatial';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptyPatchSet, scenario, scenarioVersion, studyArea } from './testing/fixtures';
import { ADDING, planningScene } from './testing/planning-scene';
import {
  captureAnnouncements,
  errorResult,
  okResult,
  renderEditor,
  type RenderOptions,
} from './testing/render';

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});

async function expectNoSeriousViolations(): Promise<void> {
  const root = document.querySelector('section[aria-labelledby="ed-title"]') ?? document.body;
  const results = await axe.run(root, { rules: { 'color-contrast': { enabled: false } } });
  const serious = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  const message = serious
    .map(
      (v) =>
        `${v.id} (${v.impact ?? ''}): ${v.nodes
          .slice(0, 3)
          .map((n) => n.target.join(' '))
          .join(' | ')}`,
    )
    .join('\n');
  expect(serious, message).toEqual([]);
}

const REF = `${process.cwd()}/../../fixtures/zona-rio/reference`;
const read = (name: string): unknown =>
  JSON.parse(readFileSync(`${REF}/${name}`, 'utf8')) as unknown;
const roads = RoadsFeatureCollectionSchema.parse(read('roads.geojson'));
const index = parseContract('NetworkIdIndex', read('network-id-index.json'));
const featureIndex = parseContract('FeatureIndex', read('feature-index.json'));
const NET = roads.networkRevisionId;

function zonaRio(o: RenderOptions = {}): RenderOptions {
  if (!index.ok || !featureIndex.ok) throw new Error('Zona Río reference does not parse');
  return {
    ...o,
    scene: {
      patchSet: emptyPatchSet(NET),
      ...o.scene,
      override: {
        'scenarios.get': () => okResult(scenario('v000001', NET)),
        'versions.get': () => okResult(scenarioVersion('v000001', 0, NET)),
        'areas.get': () => okResult(studyArea({ networkRevisionId: NET })),
        // No zone set for this network in the test scene; the zone panel says so.
        'zoneSets.list': () => okResult({ items: [], nextCursor: null }),
        'demandRevisions.get': () => errorResult('NOT_FOUND', { status: 404 }),
        ...o.scene?.override,
      },
      fetchBodies: {
        roads,
        networkIdIndex: index.value,
        featureIndex: featureIndex.value,
        ...o.scene?.fetchBodies,
      },
    },
  };
}

import { expandPlace, openPlaces } from './testing/places';
describe('Feature: 2d-editor text twins (Requirements 7.2 to 7.4, 15.12, 20.19, 21.11, 22.29)', () => {
  it('every map view has a text twin in the DOM', async () => {
    renderEditor({}, capture.spoken);
    // Feature list (network), Zone_List (zones), OD and Desire_Line tables (demand), issue list.
    expect(
      await screen.findByRole('listbox', { name: 'Road segments and intersections you can edit' }),
    ).toBeTruthy();
    expect(await screen.findByRole('list', { name: 'Places in the active set' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit trips between places' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'See all trips on the map' })).toBeTruthy();
    // State is carried by text, not color: zone kinds, traffic input states, desire line rows.
    expect(
      screen.getAllByText(/^Place inside the study area\.|^Place outside, nearby\./).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText(/\d+ of \d+ roads marked/).length).toBeGreaterThan(0);
  });
});

describe('Feature: 2d-editor axe in jsdom, serious and critical (task 19.3)', () => {
  it('the editor over the Zona Río reference network', async () => {
    renderEditor(zonaRio(), capture.spoken);
    await screen.findByRole('listbox', { name: 'Road segments and intersections you can edit' });
    await screen.findByText('This study area has no places yet.');
    await expectNoSeriousViolations();
  });

  it('Read_Only_Mode', async () => {
    renderEditor(zonaRio({ role: 'simtj-player' }), capture.spoken);
    await screen.findAllByText("View only. Your role can't edit scenarios.");
    await expectNoSeriousViolations();
  });

  it('the Study_Area_Selector', async () => {
    renderEditor(
      {
        role: 'simtj-admin',
        query: 'view=studyArea',
        scene: {
          override: {
            'fixtureBoundary.get': () =>
              okResult({
                fixtureBoundary: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [-117.025, 32.52],
                      [-117.01, 32.52],
                      [-117.01, 32.53],
                      [-117.025, 32.53],
                      [-117.025, 32.52],
                    ],
                  ],
                },
                maxStudyAreaKm2: 4,
                areaMethod: 'WGS84_ELLIPSOID_GEODESIC',
              }),
          },
        },
      },
      capture.spoken,
    );
    await screen.findByLabelText('West longitude (degrees)');
    await expectNoSeriousViolations();
  });

  it('the Zone_Drawing_Tool with the Vertex_List_Editor, the OD table and the Desire_Line_Table', async () => {
    const user = userEvent.setup();
    renderEditor({ role: 'simtj-admin' }, capture.spoken);
    await screen.findByRole('button', { name: 'Edit places' });
    const dialog = await openPlaces(user);
    await expandPlace(user, dialog, 'zone-otay');
    const vertices = within(dialog).getByRole('list', { name: 'Edit vertices' });
    expect(within(vertices).getByLabelText('Vertex 1 longitude (degrees)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit trips between places' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'See all trips on the map' })).toBeTruthy();
    await expectNoSeriousViolations();
  });

  it('the Proposal_Review_Panel with a candidate listed', async () => {
    const user = userEvent.setup();
    renderEditor({ proposalPanel: true, scene: planningScene([ADDING]) }, capture.spoken);
    await user.click(await screen.findByRole('button', { name: 'Ask for AI suggestions' }));
    await screen.findByRole('button', { name: 'Preview' });
    await expectNoSeriousViolations();
  });
});
describe('picker home and mode indicator (axe)', () => {
  it('the picker home has no serious violations', async () => {
    renderEditor({ dataRouter: true, query: '' }, capture.spoken);
    await screen.findByRole('heading', { name: 'Study areas' });
    await expectNoSeriousViolations();
  });
  it('the mode indicator over a scenario has no serious violations', async () => {
    renderEditor(
      { dataRouter: true, query: 'scenarioId=scn-test0001&versionId=v000001' },
      capture.spoken,
    );
    await screen.findByTestId('mode-indicator');
    await expectNoSeriousViolations();
  });
});
