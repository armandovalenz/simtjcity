// Congestion flow ribbons over the REAL SUMO baseline (Requirement 5, X-02): the edge metrics presigned in
// the Results_Response are checksummed, parsed with the EdgeMetrics contract and drawn on the
// committed Zona Río roads. Real MapLibre and real WebGL2; only the API and presigned URLs are stubbed.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { DEFAULT_CONGESTION_RAMP, levelForValue } from '@simtj/playback';
import type { Map as MlMap } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FlowBuffers } from '../layers/congestion-flow-data';
import { LAYER_IDS } from '../layers/layer-ids';
import { loadRealFixture, renderBrowserPlayback } from '../testing/browser-harness';
import { installEventBus } from '../../../shared/events/use-bus';

const captured = vi.hoisted(() => ({
  maps: [] as unknown[],
  buffers: [] as FlowBuffers[],
}));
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
vi.mock('../layers/congestion-flow-data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../layers/congestion-flow-data')>();
  return {
    ...actual,
    buildFlowBuffers: (...args: Parameters<typeof actual.buildFlowBuffers>) => {
      const data = actual.buildFlowBuffers(...args);
      captured.buffers.push(data);
      return data;
    },
  };
});
afterEach(() => {
  cleanup();
  installEventBus(null);
  captured.maps.length = 0;
  captured.buffers.length = 0;
});

const toggle = (): Promise<HTMLElement> =>
  screen.findByRole('switch', { name: 'Congestion overlay' }, { timeout: 30_000 });

describe('Feature: 3d-playback, congestion over the real SUMO baseline', () => {
  it('mounts the layer with one feature per road edge and shows the legend (5.1 to 5.4)', async () => {
    const f = await loadRealFixture();
    const h = renderBrowserPlayback({ role: 'simtj-admin', fixture: f });
    const button = await toggle();
    // The metrics validate (checksum, contract, network revision), so the toggle becomes enabled.
    // Under the parallel browser suite the validation takes longer than the default 1 s.
    await waitFor(
      () => {
        expect((button as HTMLButtonElement).disabled).toBe(false);
      },
      { timeout: 30_000 },
    );
    // The Focus_Panel shows the same text until the roads it ranks on have loaded, so wait for both.
    await waitFor(
      () => {
        expect(
          screen.queryByText('Per-road-segment metrics are not available for this run.'),
        ).toBeNull();
      },
      { timeout: 30_000 },
    );
    // On by default once the run has edge metrics: no click needed.
    await waitFor(
      () => {
        const map = captured.maps.at(-1) as MlMap;
        expect(map.getLayer(LAYER_IDS.congestion)).toBeDefined();
      },
      { timeout: 30_000 },
    );
    const data = captured.buffers.at(-1);
    if (data === undefined) throw new Error('no congestion ribbons were built');
    // The committed Zona Río roads carry 1,464 edges a car may drive on; 645 of them carried traffic
    // in the run, and every measured edge is drawn.
    const metrics = JSON.parse(new TextDecoder().decode(f.edgeMetricsBytes)) as {
      items: Array<{ occupancyPercent: number }>;
    };
    expect(metrics.items).toHaveLength(645);
    expect(data.edgeCount).toBeGreaterThanOrEqual(645);
    expect(data.edgeCount).toBeLessThanOrEqual(1464 + 645);
    expect(data.animatedRibbons).toBeGreaterThanOrEqual(645);
    expect(data.ribbonCount).toBeGreaterThan(data.edgeCount - 1);
    expect(data.indices.length / 3).toBeGreaterThan(10_000);
    expect(screen.getByText('Mean occupancy over the run (%)')).toBeTruthy();
    expect(button.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('No data')).toBeTruthy();
    // Four traffic levels; on the real baseline 628, 10, 4 and 3 of the 645 edges (A-18).
    for (const level of ['Free-flowing', 'Moderate', 'Heavy', 'Congested'])
      expect(screen.getByText(level)).toBeTruthy();
    const levelCounts = DEFAULT_CONGESTION_RAMP.levels.map(
      (_, level) =>
        metrics.items.filter(
          (i) => levelForValue(DEFAULT_CONGESTION_RAMP, i.occupancyPercent) === level,
        ).length,
    );
    expect(levelCounts).toEqual([628, 10, 4, 3]);
    expect(screen.getByText(/^Whole-run averages for each road segment/)).toBeTruthy();
    expect(
      screen.getByText('Simulated conditions over synthetic demand, not observed traffic.'),
    ).toBeTruthy();
    expect(h.logger.entries.filter((e) => JSON.stringify(e).includes('EDGE_METRICS'))).toEqual([]);
    // Toggling off removes the layer.
    fireEvent.click(button);
    await waitFor(() => {
      expect((captured.maps.at(-1) as MlMap).getLayer(LAYER_IDS.congestion)).toBeUndefined();
    });
    expect(button.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByText('Mean occupancy over the run (%)')).toBeNull();
    // The choice sticks: turning it on again mounts the layer again.
    fireEvent.click(button);
    await waitFor(() => {
      expect((captured.maps.at(-1) as MlMap).getLayer(LAYER_IDS.congestion)).toBeDefined();
    });
  }, 60_000);

  it('keeps the toggle disabled with the existing copy when the checksum fails (5.5)', async () => {
    const f = await loadRealFixture();
    const flipped = f.edgeMetricsBytes.slice(0);
    const view = new Uint8Array(flipped);
    view[10] = (view[10] ?? 0) ^ 0x01;
    const h = renderBrowserPlayback({
      role: 'simtj-admin',
      fixture: f,
      edgeMetricsBytes: flipped,
    });
    const button = await toggle();
    await waitFor(() => {
      expect(h.logger.entries.some((e) => e.event === 'PLAYBACK_CHECKSUM_MISMATCH')).toBe(true);
    });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute('aria-checked')).toBe('false'); // no metrics: off, never default-on
    expect(
      screen.getAllByText('Per-road-segment metrics are not available for this run.')[0],
    ).toBeTruthy();
    expect(captured.buffers).toHaveLength(0);
  });

  it('keeps the toggle disabled when the Results_Response has no edge metrics URL (5.5)', async () => {
    const f = await loadRealFixture();
    const h = renderBrowserPlayback({
      role: 'simtj-admin',
      fixture: f,
      withoutEdgeMetricsUrl: true,
    });
    const button = await toggle();
    await waitFor(() => {
      expect(h.logger.entries.some((e) => e.event === 'PLAYBACK_EDGE_METRICS_UNAVAILABLE')).toBe(
        true,
      );
    });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(
      screen.getAllByText('Per-road-segment metrics are not available for this run.')[0],
    ).toBeTruthy();
  });
});
