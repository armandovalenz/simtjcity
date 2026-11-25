// Task 17.13: zone component tests on the committed Zona Río zone fixture
// (fixtures/zona-rio/zones, read-only) behind a scripted Api_Client (a labeled fake). The map itself
// is covered by the browser suite; here the Zone_List is the text twin of the Zone_Layer.
import { readFileSync } from 'node:fs';
import { ROLES, authorize, parseContract, type Role, type ZoneSet } from '@simtj/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gatewayCandidateEdges } from '@simtj/geospatial';
import { FEATURE_INDEX_STUB, NET_ID, studyArea, zonePointer } from '../testing/fixtures';
import {
  captureAnnouncements,
  errorResult,
  okResult,
  renderEditor,
  type EditorRender,
  type RenderOptions,
} from '../testing/render';

const DIR = `${process.cwd()}/../../fixtures/zona-rio/zones`;
const rawZones = JSON.parse(readFileSync(`${DIR}/zones.geojson`, 'utf8')) as Record<
  string,
  unknown
>;
const rawManifest = JSON.parse(readFileSync(`${DIR}/manifest.json`, 'utf8')) as Record<
  string,
  unknown
>;
const ZONE_SET_ID = rawZones['zoneSetRevisionId'] as string;
// The fixture belongs to the Zona Río network; the editor test network has its own revision ID, so
// the documents are re-pointed at it. Zones, names, kinds and gateway IDs are the fixture's.
const zonaRio = parseContract('ZoneSet', { ...rawZones, networkRevisionId: NET_ID });
if (!zonaRio.ok) throw new Error('Zona Río zone fixture does not parse');
const ZONES: ZoneSet = zonaRio.value;
const manifest = { ...rawManifest, networkRevisionId: NET_ID };

import { closePlaces, expandPlace, openPlaces, placeRow } from '../testing/places';
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});

function zoneScene(o: RenderOptions = {}): RenderOptions {
  return {
    ...o,
    scene: {
      ...o.scene,
      override: {
        'zoneSets.list': () => okResult({ items: [zonePointer(ZONE_SET_ID)], nextCursor: null }),
        'zoneSets.get': () => okResult({ pointer: zonePointer(ZONE_SET_ID), manifest }),
        // The version's demand revision is on another zone set, so the newest pointer decides (A-15).
        'demandRevisions.get': () => errorResult('NOT_FOUND', { status: 404 }),
        ...o.scene?.override,
      },
      fetchBodies: { zonesGeojson: ZONES, ...o.scene?.fetchBodies },
    },
  };
}

async function open(o: RenderOptions = {}): Promise<EditorRender> {
  const view = renderEditor(zoneScene(o), capture.spoken);
  await screen.findByText(`Places ${ZONE_SET_ID}`);
  await screen.findByRole('list', { name: 'Places in the active set' });
  return view;
}

const canManage = (role: Role): boolean =>
  authorize({ role, permission: 'zones.manage', isProjectMember: true, isRunCreator: false })
    .allowed;

describe('Feature: 2d-editor zones on the Zona Río fixture (Requirements 19, 20)', () => {
  it.each(ROLES)(
    '%s sees every zone, its kind and every gateway; the drawing tool follows zones.manage',
    async (role) => {
      await open({ role });
      // The side column is a summary: the count and at most three places as map links.
      const list = screen.getByRole('list', { name: 'Places in the active set' });
      expect(within(list).getAllByRole('button').length).toBeLessThanOrEqual(3);
      expect(screen.getByTestId('places-summary').textContent).toMatch(
        new RegExp(`^${String(ZONES.features.length)} places: `),
      );
      // The table of every place, with its kind and every gateway road, is in the dialog.
      const user = userEvent.setup();
      const dialog = await openPlaces(user, !canManage(role));
      for (const zone of ZONES.features) {
        const row = await expandPlace(user, dialog, zone.properties.zoneId);
        expect(
          within(row).getByRole('button', { name: `Show ${zone.properties.name} on the map` }),
        ).toBeTruthy();
        const kind =
          zone.properties.kind === 'INTERNAL'
            ? 'Place inside the study area'
            : 'Place outside, nearby';
        const select = row.querySelector('select');
        if (select === null) expect(row.textContent).toContain(kind);
        else expect(select.value).toBe(zone.properties.kind);
        // Roads are named in words, never by raw edge ID (scenario-setup-ux R2.4).
        for (const edgeId of zone.properties.gatewayEdgeIds) {
          expect(dialog.textContent).not.toContain(`: ${edgeId},`);
        }
      }
      await closePlaces(user, dialog);
      expect(screen.queryByRole('button', { name: 'Draw zone' }) !== null).toBe(canManage(role));
      expect(screen.queryByRole('button', { name: 'Save places' }) !== null).toBe(canManage(role));
      // No editing control for a road segment outside the study area box (19.13): F is outside.
      expect(screen.queryByRole('option', { name: 'Road segment: F' })).toBeNull();
    },
  );

  it('Enter on a zone highlights it and announces its name and kind (19.10)', async () => {
    const user = userEvent.setup();
    await open();
    const first = ZONES.features[0]?.properties;
    if (first === undefined) throw new Error('fixture has zones');
    screen.getByRole('button', { name: `Show ${first.name} on the map` }).focus();
    await user.keyboard('{Enter}');
    const kind = first.kind === 'INTERNAL' ? 'internal zone' : 'surrounding zone';
    expect(capture.spoken).toContain(`${first.name}, ${kind}.`);
  });

  it('the zone reads are GETs only and the Zone_Layer adds no other request (19.15)', async () => {
    const view = await open({ role: 'simtj-player' });
    const zoneCalls = view.api.calls.filter(
      (c) => c.id.startsWith('zoneSets.') || c.id.startsWith('demandRevisions.'),
    );
    expect(zoneCalls.map((c) => c.id).sort()).toEqual([
      'demandRevisions.get',
      'zoneSets.artifact',
      'zoneSets.get',
      'zoneSets.list',
    ]);
    expect(zoneCalls.every((c) => c.body === undefined && c.idempotencyKey === undefined)).toBe(
      true,
    );
  });

  it('a zone read failure keeps the Network_Overlay and the editing controls (19.16)', async () => {
    renderEditor(
      zoneScene({
        scene: {
          override: {
            'zoneSets.list': () =>
              errorResult('SERVICE_UNAVAILABLE', { status: 503, retryable: true }),
          },
        },
      }),
      capture.spoken,
    );
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(
      screen.getByRole('listbox', { name: 'Road segments and intersections you can edit' }),
    ).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Places in the active set' })).toBeNull();
  });

  it('a zone set of another network shows the mismatch and no zone list (19.2)', async () => {
    renderEditor(
      zoneScene({
        scene: {
          override: {
            'zoneSets.get': () =>
              okResult({
                pointer: zonePointer(ZONE_SET_ID),
                manifest: { ...manifest, networkRevisionId: 'net-other-0002' },
              }),
          },
        },
      }),
      capture.spoken,
    );
    expect(await screen.findByText('These zones belong to a different network.')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Places in the active set' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Draw zone' })).toBeNull();
  });

  it('no READY zone set shows "This study area has no places yet." (19.3)', async () => {
    renderEditor(
      zoneScene({
        scene: { override: { 'zoneSets.list': () => okResult({ items: [], nextCursor: null }) } },
      }),
      capture.spoken,
    );
    expect(await screen.findByText('This study area has no places yet.')).toBeTruthy();
  });
});

const ZONE_CODES = [
  'INVALID_POLYGON',
  'SELF_INTERSECTING',
  'OUTSIDE_SERVICE_REGION',
  'INTERNAL_ZONE_OUTSIDE_STUDY_AREA',
  'SURROUNDING_ZONE_INSIDE_STUDY_AREA',
  'GATEWAY_EDGE_UNKNOWN',
  'GATEWAY_EDGE_NOT_ON_BOUNDARY',
  'DUPLICATE_ZONE_ID',
  'DUPLICATE_ZONE_NAME',
  'ZONE_HAS_NO_EDGES',
] as const;

async function renameFirstAndSave(): Promise<void> {
  const user = userEvent.setup();
  const target = ZONES.features[2]?.properties;
  if (target === undefined) throw new Error('fixture has a third zone');
  const dialog = await openPlaces(user);
  const name = within(placeRow(dialog, target.zoneId)).getByRole('textbox');
  await user.type(name, ' Norte');
  expect(within(dialog).getByText('Unsaved zone changes')).toBeTruthy();
  await user.click(within(dialog).getByRole('button', { name: 'Save places' }));
}

describe('Feature: 2d-editor zone set save (Requirements 20.11 to 20.17)', () => {
  it.each(ZONE_CODES)('a 400 with %s lists the error by zone name (20.12)', async (code) => {
    await open({
      role: 'simtj-admin',
      scene: {
        override: {
          'zoneSets.create': () =>
            errorResult('VALIDATION_ERROR', {
              status: 400,
              fieldErrors: [
                { path: '/zones/features/2/properties/gatewayEdgeIds/0', code, message: 'x' },
              ],
            }),
        },
      },
    });
    await renameFirstAndSave();
    const zoneName = `${ZONES.features[2]?.properties.name ?? ''} Norte`;
    await waitFor(() => {
      expect(screen.getAllByText(new RegExp(`^${zoneName}: `)).length).toBeGreaterThan(0);
    });
    // The draft stays (20.16).
    const dialog = screen.getByRole('dialog', { name: 'Places' });
    expect(
      within(
        placeRow(dialog, ZONES.features[2]?.properties.zoneId ?? ''),
      ).getByRole<HTMLInputElement>('textbox').value,
    ).toBe(zoneName);
  });

  it('a 400 TOO_MANY_ZONES names the limit (20.12)', async () => {
    await open({
      role: 'simtj-admin',
      scene: {
        override: {
          'zoneSets.create': () =>
            errorResult('VALIDATION_ERROR', {
              status: 400,
              fieldErrors: [{ path: '/zones/features', code: 'TOO_MANY_ZONES', message: 'x' }],
            }),
        },
      },
    });
    await renameFirstAndSave();
    expect(
      (await screen.findAllByText('A zone set can have at most 40 zones.')).length,
    ).toBeGreaterThan(0);
  });

  it('a 201 sends the draft with one key, sets the new zone set and announces (20.11, 20.14)', async () => {
    let served = ZONE_SET_ID;
    const view = await open({
      role: 'simtj-admin',
      scene: {
        override: {
          'zoneSets.create': () => {
            served = 'zones-test0002';
            return okResult(zonePointer('zones-test0002', '2026-11-09T00:00:00Z'), 201);
          },
          'zoneSets.get': () =>
            okResult({
              pointer: zonePointer(served),
              manifest: { ...manifest, zoneSetRevisionId: served },
            }),
        },
        fetchBodies: { zonesGeojson: () => ({ ...ZONES, zoneSetRevisionId: served }) },
      },
    });
    await renameFirstAndSave();
    await waitFor(() => {
      expect(capture.spoken).toContain('Saved as places zones-test0002.');
    });
    const sent = view.api.calls.filter((c) => c.id === 'zoneSets.create');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.idempotencyKey).toMatch(/.+/);
    const body = sent[0]?.body as {
      parentZoneSetRevisionId: string;
      zones: {
        features: Array<{
          properties: Record<string, unknown>;
          geometry: { coordinates: number[][][] };
        }>;
      };
    };
    expect(body.parentZoneSetRevisionId).toBe(ZONE_SET_ID);
    expect(body.zones.features).toHaveLength(ZONES.features.length);
    // Each ring is closed again, and the derived edge lists are never sent (24.6).
    for (const f of body.zones.features) {
      const ring = f.geometry.coordinates[0] ?? [];
      expect(ring[0]).toEqual(ring[ring.length - 1]);
      expect(Object.keys(f.properties).sort()).toEqual([
        'gatewayEdgeIds',
        'kind',
        'name',
        'zoneId',
      ]);
    }
    expect(parseContract('CreateZoneSetRequest', body).ok).toBe(true);
    expect(await screen.findByText('Places zones-test0002')).toBeTruthy();
    expect(screen.queryByText('Unsaved zone changes')).toBeNull();
    // No update or delete route exists for zone sets (20.15).
    expect(view.api.calls.every((c) => !c.id.includes('update') && !c.id.includes('delete'))).toBe(
      true,
    );
  });
});

describe('Feature: 2d-editor gateway candidates (Requirements 20.8, G-04)', () => {
  it('Link entrance or exit road lists only gatewayCandidateEdges within the Gateway_Tolerance', async () => {
    await open({ role: 'simtj-admin' });
    const user = userEvent.setup();
    const otay = ZONES.features.find((f) => f.properties.kind === 'SURROUNDING')?.properties;
    if (otay === undefined) throw new Error('fixture has a surrounding zone');
    const dialog = await openPlaces(user);
    await expandPlace(user, dialog, otay.zoneId);
    const select = within(dialog).getByLabelText<HTMLSelectElement>(
      'Entrance or exit road segment',
    );
    const listed = [...select.options].map((o) => o.value).filter((v) => v !== '');
    const tolerance = Number(rawManifest['gatewayToleranceMeters']);
    const expected = gatewayCandidateEdges(FEATURE_INDEX_STUB, studyArea().boundary, tolerance).map(
      (e) => e.edgeId,
    );
    expect(listed).toEqual(expected);
    // The list is a strict subset of the network when some road segment is off the box ring.
    expect(listed.length).toBeLessThan(FEATURE_INDEX_STUB.edges.length);
  });
});
