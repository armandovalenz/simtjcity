// Browser suite: the right column of the editor flows without overlap (Requirement 29.5, 29.6).
// A flex child that shrinks below its content paints over the card below it; jsdom has no layout,
// so this runs in a real page at 1,024, 1,280 and 1,440 CSS pixels. Real: layout, MapLibre
// (WebGL2 through SwiftShader). Scripted: the Api_Client and artifact fetch (testing/render.tsx).
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../../shared/theme/theme.css';
import {
  AREA_ID,
  defaultDemandStatus,
  defaultPointerView,
  demandPointerView,
  studyArea,
} from './testing/fixtures';
import { smallGeometry } from './testing/geometry';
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
const WIDTHS = [1024, 1280, 1440] as const;
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements({ stubCanvas: false, syncFrames: false });
});
afterEach(async () => {
  cleanup();
  capture.restore();
  await page.viewport(1280, 800);
});
interface Box {
  readonly name: string;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
/** Bounding boxes of the visible cards of the side column. */
function cards(): Box[] {
  const column = screen.getByTestId('editor-side-column');
  return Array.from(column.children).flatMap((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return [];
    const label =
      el.querySelector('h3, h4, summary')?.textContent ??
      el.getAttribute('aria-label') ??
      el.tagName;
    return [{ name: label, left: r.left, top: r.top, right: r.right, bottom: r.bottom }];
  });
}
/** Sub-pixel tolerance only: touching edges are not an intersection. */
function intersections(boxes: readonly Box[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i] as Box;
      const b = boxes[j] as Box;
      const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (overlapX > 1 && overlapY > 1) out.push(`${a.name} x ${b.name}`);
    }
  }
  return out;
}
/** Every card shows all of its content: nothing is cut by a height smaller than its content. */
function clipped(): string[] {
  const column = screen.getByTestId('editor-side-column');
  return Array.from(column.children).flatMap((el) =>
    el instanceof HTMLElement && el.scrollHeight > el.clientHeight + 1
      ? [el.querySelector('h3, h4, summary')?.textContent ?? el.tagName]
      : [],
  );
}
/** The small network with 24 turn movements at intersection b: a long connection list. */
function manyTurns(): ReturnType<typeof smallGeometry> {
  const g = smallGeometry();
  const first = g.connections[0];
  if (first === undefined) throw new Error('fixture has no connection');
  const extra = Array.from({ length: 22 }, (_, i) => ({ ...first, id: `:b_${String(i + 2)}` }));
  return { ...g, connections: [...g.connections, ...extra] };
}
const REVISIONS = {
  items: [demandPointerView('demand-aaa00001'), defaultPointerView()],
  nextCursor: null,
};
describe('Feature: 2d-editor inspector column layout (Requirement 29.5, 29.6)', () => {
  it.each(WIDTHS)('version mode, a signalized intersection selected, at %i px', async (width) => {
    await page.viewport(width, 800);
    const user = userEvent.setup();
    renderEditor(
      {
        config: { tileStyleUrl: STYLE_URL },
        polyfillDialog: false,
        scene: { fetchBodies: { networkGeometry: manyTurns() } },
      },
      capture.spoken,
    );
    await user.click(await screen.findByRole('option', { name: /^Intersection: b/ }));
    await screen.findByText('Type');
    expect(cards().length).toBeGreaterThan(3);
    expect(intersections(cards())).toEqual([]);
    expect(clipped()).toEqual([]);
  });
  it.each(WIDTHS)(
    'area mode with the advanced section open and a selection, at %i px',
    async (width) => {
      await page.viewport(width, 800);
      const user = userEvent.setup();
      renderEditor(
        {
          config: { tileStyleUrl: STYLE_URL },
          polyfillDialog: false,
          query: `areaId=${AREA_ID}`,
          scene: {
            fetchBodies: { networkGeometry: manyTurns() },
            override: {
              'areas.get': () =>
                okResult(studyArea({ defaultDemand: defaultDemandStatus('READY') })),
              'demandRevisions.list': () => okResult(REVISIONS),
            },
          },
        },
        capture.spoken,
      );
      await screen.findByRole('region', { name: 'Area preparation' }, { timeout: 15_000 });
      await user.click(await screen.findByRole('option', { name: /^Intersection: b/ }));
      await screen.findByText('Type');
      await user.click(screen.getByText('Advanced: custom zones and demand'));
      await waitFor(() => {
        expect(screen.getByText(/Use this only to replace the default demand/)).toBeTruthy();
      });
      expect(intersections(cards())).toEqual([]);
      expect(clipped()).toEqual([]);
    },
  );
});
