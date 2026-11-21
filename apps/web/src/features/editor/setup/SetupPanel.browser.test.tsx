// Browser suite for the Setup_Panel and the study area box over a REAL MapLibre map (software WebGL):
// axe on the panel in both locales, drawing with real pointer events, the cursor, and the time from
// the last pointer move to the redrawn box (recorded as MEASURED lines, no pass/fail threshold).
// Scripted, and labeled as fakes in testing/render.tsx: the Api_Client (fixture boundary, area).
import axe from 'axe-core';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../../../shared/a11y/base.css';
import '../../../shared/a11y/tokens.css';
import { useMap } from '../../../shared';
import { captureAnnouncements, okResult, renderEditor } from '../testing/render';
import { BOX_LAYER } from '../study-area/box-layers';
import { ZONA_RIO_BOUNDARY_COPY } from '../study-area/zona-rio-boundary';
const STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef1f4' } }],
};
const STYLE_URL = `data:application/json,${encodeURIComponent(JSON.stringify(STYLE))}`;
interface MapLike {
  getStyle(): { layers: Array<{ id: string }> };
  getCanvasContainer(): HTMLElement;
  getCanvas(): HTMLCanvasElement;
  project(at: [number, number]): { x: number; y: number };
  getSource(id: string): { serialize?: () => { data?: unknown } } | undefined;
  loaded(): boolean;
  once(type: string, fn: () => void): void;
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
const BOUNDARY = {
  fixtureBoundary: ZONA_RIO_BOUNDARY_COPY,
  maxStudyAreaKm2: 4,
  areaMethod: 'WGS84_ELLIPSOID_GEODESIC',
};
async function open(locale: 'en-US' | 'es-MX' = 'en-US') {
  const view = renderEditor(
    {
      query: 'view=studyArea',
      role: 'simtj-admin',
      locale,
      config: { tileStyleUrl: STYLE_URL },
      polyfillDialog: false,
      mapChildren: <MapProbe />,
      scene: { override: { 'fixtureBoundary.get': () => okResult(BOUNDARY) } },
    },
    capture.spoken,
  );
  await waitFor(
    () => {
      expect(probed).not.toBeNull();
    },
    { timeout: 20_000 },
  );
  await waitFor(
    () => {
      expect(probed?.getStyle().layers.some((l) => l.id === BOX_LAYER.fill)).toBe(true);
    },
    { timeout: 20_000 },
  );
  return view;
}
async function expectNoViolations(): Promise<void> {
  const root = document.querySelector('section[aria-labelledby="ed-title"]') ?? document.body;
  const results = await axe.run(root, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
  });
  const message = results.violations
    .map(
      (v) =>
        `${v.id}: ${v.nodes
          .slice(0, 3)
          .map((n) => n.target.join(' '))
          .join(' | ')}`,
    )
    .join('\n');
  expect(results.violations, message).toEqual([]);
}
describe.each(['en-US', 'es-MX'] as const)('Setup_Panel axe WCAG 2.2 AA, %s', (locale) => {
  it('has no violations on the Area step (blank and with a box)', async () => {
    await open(locale);
    await expectNoViolations();
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', {
        name: locale === 'en-US' ? 'Use the whole Zona Río area' : 'Usar toda el área de Zona Río',
      }),
    );
    await expectNoViolations();
  }, 60_000);
  it('has no violations on each of the other steps (blocked and opened)', async () => {
    await open(locale);
    const user = userEvent.setup();
    const steps = document.querySelectorAll<HTMLButtonElement>('ol[aria-label] h4 button');
    expect(steps).toHaveLength(6);
    for (const step of Array.from(steps).slice(1)) {
      await user.click(step);
      await expectNoViolations();
    }
  }, 120_000);
});
describe('study area box on a real map', () => {
  it('draws with real pointer events, uses the crosshair, and records the redraw time', async ({
    annotate,
  }) => {
    await open();
    const m = probed;
    if (m === null) throw new Error('map not ready');
    const canvas = m.getCanvas();
    const rect = canvas.getBoundingClientRect();
    const at = (fx: number, fy: number) => ({
      x: rect.left + rect.width * fx,
      y: rect.top + rect.height * fy,
    });
    const user = userEvent.setup();
    const a = at(0.35, 0.35);
    const b = at(0.55, 0.5);
    // hover: crosshair outside any box
    await user.pointer({ target: canvas, coords: { clientX: a.x, clientY: a.y } });
    expect(m.getCanvasContainer().style.cursor).toBe('crosshair');
    await user.pointer([
      { keys: '[MouseLeft>]', target: canvas, coords: { clientX: a.x, clientY: a.y } },
      { target: canvas, coords: { clientX: b.x, clientY: b.y } },
    ]);
    expect(m.getCanvasContainer().style.cursor).not.toMatch(/grab/);
    // time from the last pointer move to the redrawn box source
    const sourceData = (): string =>
      JSON.stringify(m.getSource('ed-box')?.serialize?.().data ?? null);
    const before = sourceData();
    const c = at(0.62, 0.58);
    const start = performance.now();
    await user.pointer({ target: canvas, coords: { clientX: c.x, clientY: c.y } });
    let redrawn = -1;
    await waitFor(
      () => {
        if (sourceData() === before) throw new Error('not redrawn yet');
        redrawn = performance.now() - start;
      },
      { timeout: 5_000, interval: 5 },
    );
    await user.pointer({
      keys: '[/MouseLeft]',
      target: canvas,
      coords: { clientX: c.x, clientY: c.y },
    });
    // the box exists and shows its size, and the panel's corner fields follow
    await waitFor(() => {
      expect(screen.getAllByText(/km² of 4 km² allowed$/).length).toBeGreaterThan(0);
    });
    await annotate(
      `MEASURED study-area redraw: ${redrawn.toFixed(1)} ms from the last pointer move to the updated ` +
        'box source (real MapLibre, SwiftShader, headless Chromium, Zona Río fixture boundary, single run)',
    );
    expect(redrawn).toBeGreaterThanOrEqual(0);
  }, 60_000);
});
