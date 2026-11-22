// Task 17.12: vertex drag on the map (Requirements 20.5, 20.7) on a labeled FakeMap (a MapPort fake,
// not a real MapLibre map; the browser suite covers the real one). The Vertex_List_Editor is the
// keyboard twin and shows the moved coordinate.
import { readFileSync } from 'node:fs';
import { parseContract, type ZoneSet } from '@simtj/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUX_LAYER, AUX_SRC } from '../map/layer-ids';
import { createFakeMap, type FakeMap } from '../map/testing/fake-map';
import { NET_ID, zonePointer } from '../testing/fixtures';
import {
  captureAnnouncements,
  errorResult,
  okResult,
  renderEditor,
  type RenderOptions,
} from '../testing/render';

const holder = vi.hoisted((): { map: unknown } => ({ map: null }));
vi.mock('../map/use-layer-group', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../map/use-layer-group')>()),
  useMapPort: () => holder.map,
}));

const DIR = `${process.cwd()}/../../fixtures/zona-rio/zones`;
const rawZones = JSON.parse(readFileSync(`${DIR}/zones.geojson`, 'utf8')) as Record<
  string,
  unknown
>;
const rawManifest = JSON.parse(readFileSync(`${DIR}/manifest.json`, 'utf8')) as Record<
  string,
  unknown
>;
const parsed = parseContract('ZoneSet', { ...rawZones, networkRevisionId: NET_ID });
if (!parsed.ok) throw new Error('Zona Río zone fixture does not parse');
const ZONES: ZoneSet = parsed.value;
const ZONE_SET_ID = rawZones['zoneSetRevisionId'] as string;
const manifest = { ...rawManifest, networkRevisionId: NET_ID };
let fake: FakeMap;
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  fake = createFakeMap();
  holder.map = fake;
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
  holder.map = null;
});
async function open(role: NonNullable<RenderOptions['role']>): Promise<void> {
  renderEditor(
    {
      role,
      scene: {
        override: {
          'zoneSets.list': () => okResult({ items: [zonePointer(ZONE_SET_ID)], nextCursor: null }),
          'zoneSets.get': () => okResult({ pointer: zonePointer(ZONE_SET_ID), manifest }),
          'demandRevisions.get': () => errorResult('NOT_FOUND', { status: 404 }),
        },
        fetchBodies: { zonesGeojson: ZONES },
      },
    },
    capture.spoken,
  );
  await screen.findByRole('list', { name: 'Places in the active set' });
}
const zone = ZONES.features[2]?.properties;
const ring = ZONES.features[2]?.geometry.coordinates[0] ?? [];
const at = (p: readonly number[] | undefined): { lngLat: { lng: number; lat: number } } => ({
  lngLat: { lng: p?.[0] ?? 0, lat: p?.[1] ?? 0 },
});

import { expandPlace, openPlaces } from '../testing/places';
describe('Feature: 2d-editor zone vertex drag (Requirements 20.5, 20.7)', () => {
  it('dragging a vertex handle moves that vertex in the draft and pans nothing meanwhile', async () => {
    await open('simtj-admin');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: `Show ${zone?.name ?? ''} on the map` }));
    await waitFor(() => {
      expect(fake.layers.some((l) => l.spec.id === AUX_LAYER.zoneVertices)).toBe(true);
    });
    const handles = fake.sources.get(AUX_SRC.zoneVertices)?.data as { features: unknown[] };
    expect(handles.features).toHaveLength(ring.length - 1);

    // Down 2 px from vertex 1, up at a new position.
    const v1 = ring[1];
    fake.emit('mousedown', at([(v1?.[0] ?? 0) + 0.00002, v1?.[1] ?? 0]));
    expect(fake.dragPanEnabled.value).toBe(false);
    fake.emit('mouseup', at([-117.0201, 32.5301]));
    expect(fake.dragPanEnabled.value).toBe(true);
    // The corner coordinates are text in the Places dialog, under the place's details.
    const dialog = await openPlaces(user);
    await expandPlace(user, dialog, zone?.zoneId ?? '');
    await waitFor(() => {
      expect(
        within(dialog).getByLabelText<HTMLInputElement>('Vertex 2 longitude (degrees)').value,
      ).toBe('-117.020100');
    });
    expect(
      within(dialog).getByLabelText<HTMLInputElement>('Vertex 2 latitude (degrees)').value,
    ).toBe('32.530100');
    expect(within(dialog).getByText('Unsaved zone changes')).toBeTruthy();
  });
  it('a pointer far from every vertex does not start a drag', async () => {
    await open('simtj-admin');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: `Show ${zone?.name ?? ''} on the map` }));
    await waitFor(() => {
      expect(fake.layers.some((l) => l.spec.id === AUX_LAYER.zoneVertices)).toBe(true);
    });
    fake.emit('mousedown', at([-100, 10]));
    expect(fake.dragPanEnabled.value).toBe(true);
    fake.emit('mouseup', at([-117.0201, 32.5301]));
    expect(screen.queryByText('Unsaved zone changes')).toBeNull();
  });
  it('a role without zones.editVertices gets no vertex handles', async () => {
    await open('simtj-player');
    expect(fake.layers.some((l) => l.spec.id === AUX_LAYER.zoneVertices)).toBe(false);
  });
});
