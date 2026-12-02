// Real-app screenshots of the congestion flow ribbons. Opt-in: runs only with
// `VITE_SIMTJ_CONGESTION_SHOTS=1`, because it writes PNG files (git-ignored `test-results/`).
// It renders the real PlaybackView over the committed baseline replay (no AWS, blank base map) in
// Chromium with WebGL2 (software) and captures 1600 x 900 views of a congested road segment and a
// free-flowing one, top-down and tilted, at two simulation times. The images are supporting
// material, not evidence: the assertions of congestion.browser.test.tsx are the evidence.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Map as MlMap } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { installEventBus } from '../../../shared/events/use-bus';
import '../../../shared/theme/theme.css';
import { loadRealFixture, renderBrowserPlayback } from '../testing/browser-harness';
import { parseRoads } from '../session/roads';
import { LAYER_IDS } from '../layers/layer-ids';

const OUT = '../../../../test-results/congestion-shots';
const enabled =
  (import.meta.env as Record<string, string | undefined>)['VITE_SIMTJ_CONGESTION_SHOTS'] === '1';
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
afterEach(() => {
  cleanup();
  installEventBus(null);
  captured.maps.length = 0;
});
const settle = async (map: MlMap, frames = 6): Promise<void> => {
  for (let i = 0; i < frames; i += 1) {
    await act(
      () =>
        new Promise<void>((resolve) => {
          map.once('idle', () => {
            resolve();
          });
          map.triggerRepaint();
        }),
    );
  }
};
describe.runIf(enabled)('congestion flow screenshots (supporting material)', () => {
  it('captures a congested and a free-flowing segment, top-down and tilted', async () => {
    await page.viewport(1600, 900);
    const f = await loadRealFixture();
    const metrics = JSON.parse(new TextDecoder().decode(f.edgeMetricsBytes)) as {
      items: Array<{ edgeId: string; meanSpeedMps: number; occupancyPercent: number }>;
    };
    const roads = parseRoads(JSON.parse(f.roadsJson));
    if (roads === null) throw new Error('roads did not parse');
    const lengthOf = (id: string): number => {
      const g = roads.byKey.get(`edge:${id}`)?.geometry;
      return g?.type === 'LineString' ? g.coordinates.length : 0;
    };
    const congested = [...metrics.items]
      .filter((i) => i.occupancyPercent >= 25 && lengthOf(i.edgeId) >= 2)
      .sort((a, b) => b.occupancyPercent - a.occupancyPercent)[0];
    const free = [...metrics.items]
      .filter((i) => i.occupancyPercent < 2 && i.meanSpeedMps > 8 && lengthOf(i.edgeId) >= 3)
      .sort((a, b) => b.meanSpeedMps - a.meanSpeedMps)[0];
    if (congested === undefined || free === undefined) throw new Error('no edge to show');
    const centreOf = (id: string): [number, number] => {
      const g = roads.byKey.get(`edge:${id}`)?.geometry;
      if (g?.type !== 'LineString') throw new Error('not a line');
      const mid = g.coordinates[Math.floor(g.coordinates.length / 2)] as readonly [number, number];
      return [mid[0], mid[1]];
    };
    renderBrowserPlayback({ role: 'simtj-admin', fixture: f });
    const slider = await screen.findByRole<HTMLInputElement>('slider', {}, { timeout: 30_000 });
    const toggle = await screen.findByRole('switch', { name: 'Congestion overlay' });
    await waitFor(
      () => {
        expect((toggle as HTMLButtonElement).disabled).toBe(false);
      },
      {
        timeout: 30_000,
      },
    );
    const map = captured.maps.at(-1) as MlMap;
    const container = map.getContainer();
    Object.assign(container.style, {
      position: 'fixed',
      inset: '0',
      width: '1600px',
      height: '900px',
      zIndex: '10',
    });
    map.resize();
    fireEvent.change(slider, { target: { value: '2600' } });
    // The overlay is on by default once the run has edge metrics; only switch it on if it is not.
    if (toggle.getAttribute('aria-checked') !== 'true') fireEvent.click(toggle);
    await waitFor(
      () => {
        expect(map.getLayer(LAYER_IDS.congestion)).toBeDefined();
      },
      {
        timeout: 30_000,
      },
    );
    const shoot = async (
      name: string,
      at: [number, number],
      pitch: number,
      zoom: number,
    ): Promise<void> => {
      act(() => {
        map.jumpTo({ center: at, zoom, pitch, bearing: 0 });
      });
      await settle(map);
      await page.screenshot({ path: `${OUT}/${name}.png`, element: container });
    };
    // The busiest intersection: the junction with the most road ends within 30 m.
    const nearEnds = (j: readonly [number, number]): number =>
      roads.features.filter((r) => {
        if (r.kind !== 'edge' || r.geometry.type !== 'LineString') return false;
        const ends = [r.geometry.coordinates[0], r.geometry.coordinates.at(-1)] as Array<
          readonly [number, number]
        >;
        return ends.some(
          (e) =>
            Math.hypot(
              (e[0] - j[0]) * 111_320 * Math.cos((j[1] * Math.PI) / 180),
              (e[1] - j[1]) * 110_540,
            ) < 30,
        );
      }).length;
    const junction = roads.features
      .filter((r) => r.kind === 'junction' && r.geometry.type === 'Point')
      .map((r) => ({ at: r.geometry.coordinates as unknown as [number, number] }))
      .sort((a, b) => nearEnds(b.at) - nearEnds(a.at))[0];
    if (junction !== undefined) {
      await shoot('intersection-top-down', junction.at, 0, 19.2);
      await shoot('intersection-tilted', junction.at, 60, 19);
      // Zoomed out: the flow lines lead and the vehicles are faded (flowZoomEmphasis).
      await shoot('intersection-overview', junction.at, 50, 16.8);
    }
    for (const [label, edge] of [
      ['congested', congested],
      ['free-flow', free],
    ] as const) {
      const at = centreOf(edge.edgeId);
      await shoot(`${label}-top-down`, at, 0, 18.4);
      await shoot(`${label}-tilted`, at, 60, 18.4);
    }
    // The same free-flow view a few simulated seconds later: the bands have moved.
    fireEvent.change(slider, { target: { value: '2603' } });
    await shoot('free-flow-top-down-plus3s', centreOf(free.edgeId), 0, 18.4);
    // City scale, to check the ribbon against the legend colors.
    await shoot('overview-top-down', centreOf(congested.edgeId), 0, 15.2);
    expect(map.getLayer(LAYER_IDS.congestion)).toBeDefined();
  }, 240_000);
});
