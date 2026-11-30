// Browser suite for the Proposal_Review_Panel: a real MapLibre map, the real native <dialog> and
// axe. Real here: the overlay sources and layers, focus handling and the keyboard path. Scripted:
// the Api_Client and the presigned artifact fetch, plus the planning and approval answers (labeled
// fakes in testing/planning-scene.ts). No product agent runs here.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// The Tailwind theme (ADR-012) includes the tokens and base styles and sizes the map frame.
import '../../../shared/theme/theme.css';
import { useMap } from '../../../shared';
import { LAYER, SRC } from '../map/layer-ids';
import { must } from '../testing/fixtures';
import { ADDING, planningScene } from '../testing/planning-scene';
import {
  captureAnnouncements,
  renderEditor,
  type EditorRender,
  type RenderOptions,
} from '../testing/render';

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

interface MapLike {
  getStyle(): { layers: Array<{ id: string }> };
  getSource(id: string): { serialize?: () => { data?: unknown } } | undefined;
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

const DIRECTION_CANDIDATE = {
  opId: 'op-cand-dir',
  type: 'SET_EDGE_DIRECTION' as const,
  edgeId: 'E',
  direction: 'ONE_WAY_FORWARD' as const,
};

async function open(o: RenderOptions = {}): Promise<EditorRender> {
  const view = renderEditor(
    {
      config: { tileStyleUrl: STYLE_URL },
      polyfillDialog: false,
      proposalPanel: true,
      mapChildren: <MapProbe />,
      scene: planningScene([ADDING]),
      ...o,
    },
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

describe('Feature: 2d-editor Proposal_Review_Panel on a real map (Requirements 17.6, 17.7, 17.21)', () => {
  it('draws only the candidate operations in ed-preview and removes them on "Close preview"', async () => {
    const user = userEvent.setup();
    // A direction candidate is drawn even though the checks flag it; the drawing is what is tested.
    await open({ scene: planningScene([DIRECTION_CANDIDATE]) });
    await user.click(screen.getByRole('button', { name: 'Ask for AI suggestions' }));
    await user.click(await screen.findByRole('button', { name: 'Preview' }));
    const features = (): Array<{ properties: Record<string, unknown> }> => {
      const data = must(probed).getSource(SRC.preview)?.serialize?.().data as
        { features: Array<{ properties: Record<string, unknown> }> } | undefined;
      return data?.features ?? [];
    };
    await waitFor(() => {
      expect(features().map((f) => f.properties['label'])).toEqual(['proposal']);
    });
    expect(
      must(probed)
        .getStyle()
        .layers.some((l) => l.id === LAYER.previewLabel),
    ).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Close preview' }));
    await waitFor(() => {
      expect(features()).toEqual([]);
    });
  });

  it('asks, previews and approves with the keyboard alone; the dialog traps focus and returns it', async () => {
    const user = userEvent.setup();
    const view = await open();
    const ask = screen.getByRole('button', { name: 'Ask for AI suggestions' });
    ask.focus();
    await user.keyboard('{Enter}');
    const preview = await screen.findByRole('button', { name: 'Preview' });
    preview.focus();
    await user.keyboard('{Enter}');
    const approve = await screen.findByRole('button', { name: 'Approve as new version' });
    approve.focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('alertdialog', { name: 'Approve as new version?' });
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
    // Tab wraps inside the modal dialog.
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(document.activeElement).toBe(approve);
    });
    expect(view.api.calls.some((c) => c.id === 'proposals.approve')).toBe(false);
  });
});

describe.each(['en-US', 'es-MX'] as const)(
  'Feature: 2d-editor axe, Proposal_Review_Panel, %s',
  (locale) => {
    const name = (en: string, es: string): string => (locale === 'en-US' ? en : es);
    it('has no violations with candidates listed, with a preview open and with the dialog open', async () => {
      const user = userEvent.setup();
      await open({ locale });
      await user.click(
        screen.getByRole('button', {
          name: name('Ask for AI suggestions', 'Pedir sugerencias de IA'),
        }),
      );
      await user.click(
        await screen.findByRole('button', { name: name('Preview', 'Previsualizar') }),
      );
      await expectNoViolations();
      await user.click(
        screen.getByRole('button', {
          name: name('Approve as new version', 'Aprobar como versión nueva'),
        }),
      );
      await screen.findByRole('alertdialog');
      await expectNoViolations();
    });
  },
);
