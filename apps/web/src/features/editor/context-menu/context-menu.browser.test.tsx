// Browser suite, Requirement 32: the context menu on a real MapLibre map with real (trusted) input.
// A right-click is a real right-button press and release (Playwright through the provider); a
// right-drag is CDP `Input.dispatchMouseEvent` with the button held, because MapLibre rotates and
// pitches on it. The Api_Client and artifact fetch are labeled fakes (testing/render.tsx); the style
// is a local data URL, so no tile request leaves the machine.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cdp, page } from 'vitest/browser';
// The Tailwind theme (ADR-012) includes the tokens and base styles and sizes the map frame.
import '../../../shared/theme/theme.css';
import { useMap } from '../../../shared';
import { LAYER } from '../map/layer-ids';
import { must } from '../testing/fixtures';
import { captureAnnouncements, renderEditor } from '../testing/render';
const STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef1f4' } }],
};
const STYLE_URL = `data:application/json,${encodeURIComponent(JSON.stringify(STYLE))}`;
interface MapLike {
  getStyle(): { layers: Array<{ id: string }> };
  project(lngLat: [number, number]): { x: number; y: number };
  getBearing(): number;
  getCanvasContainer(): HTMLElement;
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
async function open(): Promise<void> {
  renderEditor(
    { config: { tileStyleUrl: STYLE_URL }, polyfillDialog: false, mapChildren: <MapProbe /> },
    capture.spoken,
  );
  await screen.findByRole('listbox');
  await waitFor(
    () => {
      expect(probed).not.toBeNull();
    },
    { timeout: 15_000 },
  );
  await waitFor(() => {
    expect(
      must(probed)
        .getStyle()
        .layers.some((l) => l.id === LAYER.edges),
    ).toBe(true);
  });
}
const map = (): MapLike => must(probed);
/** The overlay fits the study area after load; wait until a coordinate stops moving on screen. */
async function settled(lngLat: [number, number]): Promise<void> {
  let last = '';
  let same = 0;
  for (let i = 0; i < 200 && same < 10; i += 1) {
    const p = map().project(lngLat);
    const now = `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
    same = now === last ? same + 1 : 0;
    last = now;
    await new Promise((r) => requestAnimationFrame(r));
  }
}
// Road segment E: the Map key card floats over the middle of the map and would take the press.
const MID_E: [number, number] = [-116.9995, 32.5];
/** Pixel position inside the canvas container of a coordinate, and the same in the page's frame. */
function pixelOf(lngLat: [number, number]): { x: number; y: number } {
  return map().project(lngLat);
}
/** CDP takes coordinates of the top-level page: add the offset of the test iframe, if any. */
function pagePoint(local: { x: number; y: number }): { x: number; y: number } {
  const box = map().getCanvasContainer().getBoundingClientRect();
  const frame = window.frameElement?.getBoundingClientRect();
  return { x: (frame?.left ?? 0) + box.left + local.x, y: (frame?.top ?? 0) + box.top + local.y };
}
async function rightClickAt(lngLat: [number, number]): Promise<void> {
  await settled(lngLat);
  const at = pixelOf(lngLat);
  await page.elementLocator(map().getCanvasContainer()).click({
    button: 'right',
    position: { x: at.x, y: at.y },
    // The map chrome floats over the canvas; the press is still a real one at that position.
    force: true,
  });
}
async function rightDrag(
  from: { x: number; y: number },
  by: { dx: number; dy: number },
): Promise<void> {
  const send = (
    type: 'mouseMoved' | 'mousePressed' | 'mouseReleased',
    x: number,
    y: number,
    buttons: number,
  ): Promise<unknown> =>
    cdp().send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: type === 'mouseMoved' ? 'none' : 'right',
      buttons,
      clickCount: type === 'mouseMoved' ? 0 : 1,
    });
  const start = pagePoint(from);
  await send('mouseMoved', start.x, start.y, 0);
  await send('mousePressed', start.x, start.y, 2);
  for (let step = 1; step <= 8; step += 1) {
    await send('mouseMoved', start.x + (by.dx * step) / 8, start.y + (by.dy * step) / 8, 2);
  }
  await send('mouseReleased', start.x + by.dx, start.y + by.dy, 0);
}
describe('Feature: 2d-editor context menu on a real map (Requirements 32.1, 32.2)', () => {
  it('a real right-click on a road segment selects it, opens the menu at the pointer and suppresses the browser menu', async () => {
    await open();
    let prevented = false;
    const watch = (event: Event): void => {
      prevented = event.defaultPrevented;
    };
    window.addEventListener('contextmenu', watch);
    try {
      // Bus route osm-route-1 runs along E: a road tool puts the road segment before it (#308).
      must(document.querySelector<HTMLElement>('[data-tool="directions"]')).click();
      await rightClickAt(MID_E);
      const menu = await screen.findByRole('menu', { name: /Actions/ });
      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((el) => el.getAttribute('data-action')),
      ).toEqual(['reverse', 'makeOneWay', 'zoomTo']);
      const section = document.querySelector('section[aria-labelledby="ed-inspector-h"]');
      expect(within(section as HTMLElement).getByText('Avenida Revolución')).toBeTruthy();
      expect(prevented).toBe(true);
      // The menu sits at the pointer, inside the viewport, and has focus.
      const box = menu.getBoundingClientRect();
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(window.innerWidth);
      expect(menu.contains(document.activeElement)).toBe(true);
    } finally {
      window.removeEventListener('contextmenu', watch);
    }
  });
  it('with the Pointer tool, a click on a bus route over a road segment picks the route (#308)', async () => {
    await open();
    await rightClickAt(MID_E);
    const menu = await screen.findByRole('menu', { name: /Actions/ });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((el) => el.getAttribute('data-action')),
    ).toEqual(['editLine', 'zoomTo']);
    await waitFor(() => {
      expect(capture.spoken).toContain('Bus route osm-route-1 selected.');
    });
    // A left click with the Pointer tool uses the same hit-test.
    capture.spoken.length = 0;
    const at = pixelOf(MID_E);
    await page.elementLocator(map().getCanvasContainer()).click({
      position: { x: at.x, y: at.y },
      force: true,
    });
    await waitFor(() => {
      expect(capture.spoken).toContain('Bus route osm-route-1 selected.');
    });
  });
  it('a right-click on empty map opens no menu', async () => {
    await open();
    await rightClickAt([-116.9, 32.6]);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(screen.queryByRole('menu')).toBeNull();
  });
  it('a right-drag still rotates the map and opens no menu', async () => {
    await open();
    await settled(MID_E);
    const before = map().getBearing();
    const at = pixelOf(MID_E);
    await rightDrag(at, { dx: 120, dy: 0 });
    await waitFor(() => {
      expect(Math.abs(map().getBearing() - before)).toBeGreaterThan(1);
    });
    expect(screen.queryByRole('menu')).toBeNull();
  });
  it('closes when the map moves', async () => {
    await open();
    await rightClickAt(MID_E);
    await screen.findByRole('menu');
    // A wheel turn zooms the map without any press, so only the camera change can close the menu.
    const at = pagePoint({ x: 200, y: 200 });
    await cdp().send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: at.x,
      y: at.y,
      deltaX: 0,
      deltaY: -240,
    });
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
  });
});
