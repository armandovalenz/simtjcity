// Catalog (Ruta 664) base routes in a roads 1.1.0 document: listed by name in the bus route
// dropdown, disclosed as reference routes, and editable like any base route (Requirements 4.1 to
// 4.7). Behind a scripted Api_Client and fetch (labeled fakes); jsdom.
import type { PatchSet } from '@simtj/contracts';
import { RoadsFeatureCollectionSchema } from '@simtj/geospatial';
import { indexOf } from '@simtj/scenario-engine/testing';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDialogBridge } from '../shared-ui/dialog-bridge';
import { smallRoads } from '../testing/fixtures';
import { smallGeometry } from '../testing/geometry';
import { captureAnnouncements, renderEditor } from '../testing/render';

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
  act(() => {
    resetDialogBridge();
  });
});

const CATALOG_ID = 'catalog-route-664-a';
const NAME = 'Ruta 664 · Línea 1';

function catalogRoads(): ReturnType<typeof smallRoads> {
  const base = smallRoads();
  return {
    ...base,
    schemaVersion: '1.1.0',
    transitRoutes: [
      { routeId: 'osm-route-1', name: 'Zeta', stopIds: ['stop-a', 'stop-b'], headwayMinutes: 10 },
      { routeId: CATALOG_ID, name: NAME, stopIds: ['stop-a', 'stop-b'], headwayMinutes: 20 },
    ].sort((a, b) => (a.routeId < b.routeId ? -1 : 1)),
  };
}

describe('catalog base routes (roads 1.1.0)', () => {
  it('the fixture is a valid roads 1.1.0 document', () => {
    expect(RoadsFeatureCollectionSchema.safeParse(catalogRoads()).success).toBe(true);
  });

  it('lists routes by name, discloses the catalog route and saves a headway change as the same routeId', async () => {
    const user = userEvent.setup();
    const roads = catalogRoads();
    const view = renderEditor(
      {
        scene: {
          patchSet: {
            schemaVersion: '1.0.0',
            baseNetworkRevisionId: roads.networkRevisionId,
            operations: [],
          },
          fetchBodies: { roads, networkIdIndex: indexOf(roads), networkGeometry: smallGeometry() },
        },
      },
      capture.spoken,
    );
    await screen.findByRole('listbox', { name: /road segments and intersections you can edit/i });
    const select = screen.getByLabelText('Bus route');
    const labels = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(labels).toEqual(['Choose a route', NAME, 'Zeta']);
    expect(screen.queryByTestId('catalog-route-disclosure')).toBeNull();

    await user.selectOptions(select, 'Zeta');
    expect(screen.queryByTestId('catalog-route-disclosure')).toBeNull();
    await user.selectOptions(select, CATALOG_ID);
    expect(screen.getByTestId('catalog-route-disclosure').textContent).toContain(
      'Reference route from Ruta 664',
    );

    await user.click(screen.getByText('Advanced'));
    const headway = screen.getByLabelText('Headway (minutes)');
    await user.clear(headway);
    await user.type(headway, '15{Enter}');
    await waitFor(() => {
      expect(screen.getByText('Unsaved changes')).toBeTruthy();
    });
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    await waitFor(() => {
      expect(view.api.calls.some((c) => c.id === 'versions.create')).toBe(true);
    });
    const body = view.api.calls.find((c) => c.id === 'versions.create')?.body as {
      patchSet: PatchSet;
    };
    const ops = body.patchSet.operations;
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({
      type: 'UPSERT_TRANSIT_ROUTE',
      routeId: CATALOG_ID,
      headwayMinutes: 15,
    });
  });
});
