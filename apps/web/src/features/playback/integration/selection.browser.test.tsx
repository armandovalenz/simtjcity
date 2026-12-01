// Replay selection in real MapLibre + WebGL2 (software rendering), over the committed Zona Río
// roads and the real SUMO baseline run: a click selects the top feature under the pointer (signal,
// then intersection, then road segment), shift+click adds, Esc clears, hover shows a pointer cursor.
// The traffic signal comes from a NetworkGeometry fixture translated onto a real intersection, so
// the signal-over-intersection priority is exercised on the real map. Screenshots are written only
// with `VITE_SIMTJ_SELECTION_SHOTS=1` and are supporting material, not evidence.
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import type { Map as MlMap } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { MapProvider } from '../../../shared';
import { installEventBus } from '../../../shared/events/use-bus';
import '../../../shared/theme/theme.css';
import { Replay2DLayer } from '../layers2d/Replay2DLayer';
import { PlaybackView3D } from '../PlaybackView3D';
import { ReplayControls } from '../replay/ReplayControls';
import { ReplaySessionProvider, useReplaySessionInternal } from '../replay/ReplaySessionProvider';
import { ReplaySelectionPanel } from '../selection/ReplaySelection2D';
import type { SelectionController } from '../selection/selection-controller';
import { SELECTION_LAYER_IDS } from '../selection/selection-layer';
import {
  loadRealFixture,
  renderBrowserPlayback,
  REAL_RUN_ID,
  type RealFixture,
} from '../testing/browser-harness';
import signalizedJunction from '../../../../../../packages/contracts/fixtures/valid/network-geometry/1.0.0/signalized-junction.json';

const captured = vi.hoisted(() => ({ maps: [] as unknown[] }));
vi.mock('../../../shared/map/maplibre', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/map/maplibre')>();
  return {
    ...actual,
    createMap: (o: Parameters<typeof actual.createMap>[0]) => {
      const map = actual.createMap(o);
      captured.maps.push(map);
      return map;
    },
  };
});

const SHOTS = '../../../../test-results/replay-selection';
const shots =
  (import.meta.env as Record<string, string | undefined>)['VITE_SIMTJ_SELECTION_SHOTS'] === '1';

const probe: { controller: SelectionController | null } = { controller: null };
function Probe(): null {
  probe.controller = useReplaySessionInternal().selection;
  return null;
}
afterEach(() => {
  cleanup();
  installEventBus(null);
  captured.maps.length = 0;
  probe.controller = null;
});

const controller = (): SelectionController => {
  if (probe.controller === null) throw new Error('no selection controller');
  return probe.controller;
};
const theMap = (): MlMap => {
  const m = captured.maps.at(-1) as MlMap | undefined;
  if (m === undefined) throw new Error('no map');
  return m;
};

/** The committed signalized-junction geometry, moved so its signal sits at `target`. */
function geometryAt(f: RealFixture, target: readonly [number, number]): ArrayBuffer {
  const doc = signalizedJunction as unknown as {
    junctions: { junctionId: string; position: [number, number] }[];
  } & Record<string, unknown>;
  const anchor = doc.junctions[0]?.position as [number, number];
  const dLon = target[0] - anchor[0];
  const dLat = target[1] - anchor[1];
  const move = (v: unknown): unknown => {
    if (Array.isArray(v)) {
      return typeof v[0] === 'number' && typeof v[1] === 'number' && v.length === 2
        ? [v[0] + dLon, v[1] + dLat]
        : v.map(move);
    }
    if (v !== null && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, move(x)]));
    }
    return v;
  };
  const moved = move(doc) as Record<string, unknown>;
  const [w, so, e, n] = doc['bboxWgs84'] as [number, number, number, number];
  moved['bboxWgs84'] = [w + dLon, so + dLat, e + dLon, n + dLat];
  moved['networkRevisionId'] = f.manifest['networkRevisionId'];
  return new TextEncoder().encode(JSON.stringify(moved)).buffer;
}

const idle = (map: MlMap): Promise<void> =>
  act(
    () =>
      new Promise<void>((resolve) => {
        map.once('idle', () => {
          resolve();
        });
        map.triggerRepaint();
      }),
  );

/** Centre the camera on `lngLat`, wait for the selection layers to have the tile, return the canvas centre. */
async function centreOn(
  map: MlMap,
  lngLat: readonly [number, number],
  zoom: number,
  layerId: string,
): Promise<{ x: number; y: number }> {
  act(() => {
    // Padding moves the target below the stack of cards the view shows at the top centre.
    map.jumpTo({
      center: [lngLat[0], lngLat[1]],
      zoom,
      pitch: 0,
      bearing: 0,
      padding: { top: 420, bottom: 0, left: 0, right: 0 },
    });
  });
  await idle(map);
  const c = map.getCanvas();
  const projected = map.project([lngLat[0], lngLat[1]]);
  const point = { x: Math.round(projected.x), y: Math.round(projected.y) };
  expect(c.clientWidth).toBeGreaterThan(0);
  await waitFor(
    () => {
      expect(
        map.queryRenderedFeatures(
          [
            [point.x - 5, point.y - 5],
            [point.x + 5, point.y + 5],
          ],
          { layers: [layerId] },
        ).length,
      ).toBeGreaterThan(0);
    },
    { timeout: 30_000, interval: 250 },
  );
  return point;
}

async function clickAt(map: MlMap, point: { x: number; y: number }, shift = false): Promise<void> {
  const canvas = map.getCanvas();
  // Shift is held down as a real key, so the click carries `shiftKey` like a user's.
  if (shift) await userEvent.keyboard('{Shift>}');
  try {
    await userEvent.click(canvas, { position: point, force: true });
  } finally {
    if (shift) await userEvent.keyboard('{/Shift}');
  }
}

/** The most useful real features: a signal-free junction with three or more drivable road segments, and a long edge. */
function pickTargets(c: SelectionController): {
  junctionId: string;
  junction: readonly [number, number];
  edgeId: string;
  edgeMid: readonly [number, number];
} {
  const { index } = c.snapshot();
  const junction = [...index.junctions.values()].find((j) => j.edgeIds.length >= 3);
  if (junction === undefined) throw new Error('no junction with three road segments');
  const near = new Set(junction.edgeIds);
  // A long edge not touching the junction, so the click is far from any intersection marker.
  const edge = [...index.edges.values()]
    .filter((e) => !near.has(e.id) && e.lengthMeters > 120 && e.coordinates.length >= 2)
    .sort((a, b) => b.lengthMeters - a.lengthMeters)[0];
  if (edge === undefined) throw new Error('no long road segment');
  // A drawn vertex (or the middle of a straight two-point segment) lies on the line; a chord may not.
  const coords = edge.coordinates;
  const mid: readonly [number, number] =
    coords.length === 2
      ? [
          ((coords[0] as readonly [number, number])[0] +
            (coords[1] as readonly [number, number])[0]) /
            2,
          ((coords[0] as readonly [number, number])[1] +
            (coords[1] as readonly [number, number])[1]) /
            2,
        ]
      : (coords[Math.floor(coords.length / 2)] as readonly [number, number]);
  return {
    junctionId: junction.id,
    junction: junction.position,
    edgeId: edge.id,
    edgeMid: mid,
  };
}

describe('replay selection in real MapLibre (3D)', () => {
  it('click picks signal over intersection over road segment, shift+click adds, Esc clears', async () => {
    await page.viewport(1600, 900);
    const f = await loadRealFixture();
    // First pass without geometry just to learn a real intersection; the signal is placed on it.
    renderBrowserPlayback({
      role: 'simtj-admin',
      fixture: f,
      view: (p) => (
        <ReplaySessionProvider
          projectId={p.projectId}
          runId={REAL_RUN_ID}
          role={p.role}
          deps={p.deps}
        >
          <Probe />
          <div className="h-[860px] w-full">
            <PlaybackView3D />
          </div>
        </ReplaySessionProvider>
      ),
    });
    await waitFor(
      () => {
        expect(controller().snapshot().index.edges.size).toBeGreaterThan(0);
      },
      { timeout: 60_000, interval: 250 },
    );
    const t = pickTargets(controller());
    const map = theMap();
    expect(controller().snapshot().index.signals.size).toBe(0);
    const edgeCentre = await centreOn(map, t.edgeMid, 17.2, SELECTION_LAYER_IDS.edgeHit);

    // Hover: a pointer cursor over a road segment and a hover highlight, not selected.
    await userEvent.hover(map.getCanvas(), { position: edgeCentre, force: true });
    await waitFor(() => {
      expect(map.getCanvas().style.cursor).toBe('pointer');
    });
    await clickAt(map, edgeCentre);
    await waitFor(() => {
      expect(controller().snapshot().ids.edges).toHaveLength(1);
    });
    expect(controller().snapshot().ids.junctions).toEqual([]);
    const edgeId = controller().snapshot().ids.edges[0] as string;
    expect(controller().snapshot().index.edges.get(edgeId)).toBeDefined();
    expect(screen.getByTestId('selection-info-card').textContent).toContain('Lanes');
    expect(screen.getByTestId('selection-info-card').textContent).toContain(
      'Simulated whole-run average',
    );
    // The highlight is feature state, not a data rewrite.
    expect(map.getFeatureState({ source: 'simtj-pb-sel-edges', id: edgeId })).toMatchObject({
      selected: true,
    });

    // An intersection beats the road segments that meet there.
    const junctionCentre = await centreOn(map, t.junction, 18, SELECTION_LAYER_IDS.junctionHit);
    await clickAt(map, junctionCentre);
    await waitFor(() => {
      expect(controller().snapshot().ids.junctions).toEqual([t.junctionId]);
    });
    expect(controller().snapshot().ids.edges).toEqual([]);
    expect(screen.getByTestId('selection-info-card').textContent).toContain(
      'Connected road segments',
    );
    if (shots) {
      await page.screenshot({ path: `${SHOTS}/3d-selected-intersection-with-info-card.png` });
    }

    // Shift+click on a road segment adds it.
    const edgeAgain = await centreOn(map, t.edgeMid, 17.2, SELECTION_LAYER_IDS.edgeHit);
    await clickAt(map, edgeAgain, true);
    await waitFor(() => {
      expect(controller().snapshot().ids.edges).toHaveLength(1);
    });
    expect(controller().snapshot().ids.junctions).toEqual([t.junctionId]);

    // Esc on the map clears everything.
    map.getCanvas().focus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(controller().snapshot().ids).toEqual({ edges: [], junctions: [], signals: [] });
    });
    expect(screen.queryByTestId('selection-info-card')).toBeNull();
  }, 240_000);

  it('a traffic signal on an intersection wins over the intersection and the road segments', async () => {
    await page.viewport(1600, 900);
    const f = await loadRealFixture();
    // The first render learns the intersection; the second serves a geometry whose signal is on it.
    const first = renderBrowserPlayback({
      role: 'simtj-admin',
      fixture: f,
      view: (p) => (
        <ReplaySessionProvider
          projectId={p.projectId}
          runId={REAL_RUN_ID}
          role={p.role}
          deps={p.deps}
        >
          <Probe />
          <div className="h-[860px] w-full">
            <PlaybackView3D />
          </div>
        </ReplaySessionProvider>
      ),
    });
    await waitFor(
      () => {
        expect(controller().snapshot().index.junctions.size).toBeGreaterThan(0);
      },
      { timeout: 60_000, interval: 250 },
    );
    const t = pickTargets(controller());
    first.unmount();
    captured.maps.length = 0;
    renderBrowserPlayback({
      role: 'simtj-admin',
      fixture: f,
      networkGeometryBytes: geometryAt(f, t.junction),
      view: (p) => (
        <ReplaySessionProvider
          projectId={p.projectId}
          runId={REAL_RUN_ID}
          role={p.role}
          deps={p.deps}
        >
          <Probe />
          <div className="h-[860px] w-full">
            <PlaybackView3D />
          </div>
        </ReplaySessionProvider>
      ),
    });
    await waitFor(
      () => {
        expect(controller().snapshot().index.signals.size).toBe(1);
      },
      { timeout: 60_000, interval: 250 },
    );
    const map = theMap();
    const centre = await centreOn(map, t.junction, 18, SELECTION_LAYER_IDS.signalHit);
    await clickAt(map, centre);
    await waitFor(() => {
      expect(controller().snapshot().ids.signals).toEqual(['j1']);
    });
    expect(controller().snapshot().ids.junctions).toEqual([]);
    expect(controller().snapshot().ids.edges).toEqual([]);
    const card = screen.getByTestId('selection-info-card').textContent;
    expect(card).toContain('Selected traffic signal');
    expect(card).toContain('Program and phase count: not in this run’s data.');

    // Real layout: the card, expanded or docked, never covers the chips or the player bar.
    const box = (el: Element): DOMRect => el.getBoundingClientRect();
    const apart = (a: DOMRect, b: DOMRect): boolean =>
      a.right <= b.left + 0.5 ||
      b.right <= a.left + 0.5 ||
      a.bottom <= b.top + 0.5 ||
      b.bottom <= a.top + 0.5;
    const chips = screen.getByRole('group', { name: 'Data labels for this replay' });
    const bar = screen.getByRole('group', { name: 'Playback controls' });
    const expanded = screen.getByTestId('selection-info-card');
    for (const c of [...chips.children]) expect(apart(box(expanded), box(c))).toBe(true);
    expect(apart(box(expanded), box(bar))).toBe(true);
    // Collapse from the keyboard: a chip in the top-right dock, focus kept on its toggle.
    screen.getByRole('button', { name: 'Collapse the selection details' }).focus();
    await userEvent.keyboard('{Enter}');
    const chip = await screen.findByRole('button', { name: 'Expand the selection details' });
    expect(document.activeElement).toBe(chip);
    const docked = screen.getByTestId('selection-info-card');
    expect(docked.dataset['docked']).toBe('true');
    expect(screen.getByTestId('selection-dock').contains(docked)).toBe(true);
    expect(docked.textContent).toBe('Traffic signal · 1 intersection');
    // Each chip (the row keeps room clear for the dock) and the panel toggle below stay uncovered.
    for (const c of [...chips.children]) expect(apart(box(docked), box(c))).toBe(true);
    expect(apart(box(docked), box(bar))).toBe(true);
    const cameraToggle = box(screen.getByRole('button', { name: 'Camera' }));
    const r = (b: DOMRect): string => [b.left, b.top, b.right, b.bottom].map(Math.round).join(',');
    expect(apart(box(docked), cameraToggle), `${r(box(docked))} vs ${r(cameraToggle)}`).toBe(true);
    // Close from the keyboard clears the selection and hands focus back to the map.
    screen.getByRole('button', { name: 'Close and clear the selection' }).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => {
      expect(controller().snapshot().ids.signals).toEqual([]);
    });
    expect(screen.queryByTestId('selection-info-card')).toBeNull();
    expect(document.activeElement?.getAttribute('role')).toBe('application');
  }, 240_000);
});

describe('replay selection in real MapLibre (2D)', () => {
  it('selects a road segment on the 2D map and shows the card in the panel', async () => {
    await page.viewport(1600, 900);
    const f = await loadRealFixture();
    renderBrowserPlayback({
      role: 'simtj-admin',
      fixture: f,
      view: (p) => (
        <ReplaySessionProvider
          projectId={p.projectId}
          runId={REAL_RUN_ID}
          role={p.role}
          deps={p.deps}
        >
          <Probe />
          <div className="flex h-[860px] w-full gap-3">
            <div className="h-full min-w-0 flex-1">
              <MapProvider>
                <Replay2DLayer />
              </MapProvider>
            </div>
            <div className="w-80 overflow-y-auto">
              <ReplayControls />
              <ReplaySelectionPanel />
            </div>
          </div>
        </ReplaySessionProvider>
      ),
    });
    await waitFor(
      () => {
        expect(controller().snapshot().index.edges.size).toBeGreaterThan(0);
      },
      { timeout: 60_000, interval: 250 },
    );
    const t = pickTargets(controller());
    const map = theMap();
    const centre = await centreOn(map, t.edgeMid, 17.2, SELECTION_LAYER_IDS.edgeHit);
    await clickAt(map, centre);
    await waitFor(() => {
      expect(controller().snapshot().ids.edges).toHaveLength(1);
    });
    const card = screen.getByTestId('selection-info-card');
    expect(card.textContent).toContain('Selected road segment');
    expect(card.textContent).toContain('Whole-run congestion');
    // The combobox lists the same item: the map and the panel share one selection.
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0);
    if (shots) {
      await page.screenshot({ path: `${SHOTS}/2d-selected-road-segment.png` });
    }
  }, 240_000);
});
