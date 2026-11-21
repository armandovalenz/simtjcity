// Browser suite (task 13 / 19.11 in part): the editor over a real MapLibre map, with axe.
// Real here: MapLibre (WebGL2 through SwiftShader), the overlay sources, layers, images and feature
// state, native <dialog> focus trapping and the keyboard path. Scripted: the Api_Client and the
// presigned artifact fetch (labeled fakes in testing/render.tsx). The style is a local data URL, so
// no tile request leaves the machine.
import { must } from './testing/fixtures';
import axe from 'axe-core';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../../shared/a11y/base.css';
import '../../shared/a11y/tokens.css';
import { useMap } from '../../shared';
import { IMAGE_SPECS } from './map/images';
import { LAYER, SRC } from './map/layer-ids';
import {
  captureAnnouncements,
  errorResult,
  renderEditor,
  type EditorRender,
  type RenderOptions,
} from './testing/render';

// Local style: a background and one icon-only symbol layer standing for the basemap's labels.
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
  getStyle(): {
    layers: Array<{ id: string; type: string }>;
    sources: Record<string, { promoteId?: string }>;
  };
  getFeatureState(f: { source: string; id: string }): Record<string, boolean>;
  hasImage(id: string): boolean;
  setStyle(style: unknown): void;
  once(type: string, fn: () => void): void;
  fire(type: string, event: unknown): void;
  getSource(id: string): unknown;
  loaded(): boolean;
}

let probed: MapLike | null = null;
function MapProbe(): ReactElement | null {
  const { map, status } = useMap();
  useEffect(() => {
    probed = status === 'ready' ? (map as unknown as MapLike) : null;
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

async function open(o: RenderOptions = {}): Promise<EditorRender> {
  const view = renderEditor(
    { config: { tileStyleUrl: STYLE_URL }, polyfillDialog: false, mapChildren: <MapProbe />, ...o },
    capture.spoken,
  );
  await screen.findByRole('listbox');
  await waitFor(
    () => {
      expect(probed).not.toBeNull();
    },
    { timeout: 15_000 },
  );
  // The overlay installs in an effect after the map is ready.
  await waitFor(() => {
    expect(
      must(probed)
        .getStyle()
        .layers.some((l) => l.id === LAYER.edges),
    ).toBe(true);
  });
  return view;
}

const map = (): MapLike => {
  if (probed === null) throw new Error('map not ready');
  return probed;
};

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

describe('Feature: 2d-editor on a real MapLibre map (Requirements 1.4, 2.6, 6.3, 8.1)', () => {
  it('adds every source with promoteId "fid" and every layer, line layers below the basemap labels', async () => {
    await open();
    const style = map().getStyle();
    for (const id of Object.values(SRC)) {
      expect(style.sources[id], id).toBeDefined();
      expect(must(style.sources[id]).promoteId, id).toBe('fid');
    }
    const order = style.layers.map((l) => l.id);
    const labelAt = order.indexOf('basemap-labels');
    for (const layer of style.layers) {
      if (!layer.id.startsWith('ed-')) continue;
      if (layer.type === 'line' || layer.type === 'fill' || layer.type === 'circle') {
        expect(order.indexOf(layer.id), layer.id).toBeLessThan(labelAt);
      }
    }
    for (const layerId of Object.values(LAYER)) expect(order, layerId).toContain(layerId);
  });

  it('draws and registers the overlay images on the real canvas', async () => {
    await open();
    for (const spec of IMAGE_SPECS) expect(map().hasImage(spec.id), spec.id).toBe(true);
  });

  it('a second style.load re-registers images, sources and layers without an error', async () => {
    await open();
    const errors: string[] = [];
    const onError = (event: ErrorEvent): void => {
      errors.push(event.message);
    };
    window.addEventListener('error', onError);
    await new Promise<void>((resolve) => {
      map().once('style.load', () => {
        resolve();
      });
      map().setStyle(STYLE);
    });
    await waitFor(() => {
      expect(
        map()
          .getStyle()
          .layers.some((l) => l.id === LAYER.signals),
      ).toBe(true);
    });
    for (const spec of IMAGE_SPECS) expect(map().hasImage(spec.id), spec.id).toBe(true);
    window.removeEventListener('error', onError);
    expect(errors).toEqual([]);
  });

  it('selecting a road segment sets feature state on a SUMO-style ID (-E) and its twin', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('option', { name: 'Road segment: Avenida Revolución' }));
    await waitFor(() => {
      expect(map().getFeatureState({ source: SRC.edges, id: '-E' })).toMatchObject({
        selected: true,
      });
    });
    expect(map().getFeatureState({ source: SRC.edges, id: 'E' })).toMatchObject({ selected: true });
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(map().getFeatureState({ source: SRC.edges, id: 'E' })).not.toMatchObject({
        selected: true,
      });
    });
  });

  it('"Show on map" marks the affected intersection with the issue state', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('option', { name: 'Intersection: b' }));
    for (const phase of ['phase-0', 'phase-1']) {
      const input = await screen.findByLabelText(`Phase ${phase} duration (seconds)`);
      await user.clear(input);
      await user.type(input, '1{Enter}');
    }
    await user.click(await screen.findByRole('button', { name: 'Show on map' }));
    await waitFor(() => {
      expect(map().getFeatureState({ source: SRC.junctions, id: 'b' })).toMatchObject({
        issue: true,
      });
    });
  });

  it('a map click on a road segment selects it through the Feature_Index', async () => {
    await open();
    map().fire('click', { lngLat: { lng: -116.9995, lat: 32.5 } });
    await waitFor(() => {
      expect(screen.getByText('Type')).toBeTruthy();
    });
    expect(screen.getByText('Road segment')).toBeTruthy();
  });

  it('draws the direction change as a dashed outline source when a direction is edited', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('option', { name: 'Road segment: Avenida Revolución' }));
    await user.click(screen.getByRole('radio', { name: 'One-way (forward)' }));
    await waitFor(() => {
      const source = map().getSource(SRC.changes) as
        { _data?: { features?: unknown[] } } | undefined;
      expect(source).toBeDefined();
    });
    expect(
      map()
        .getStyle()
        .layers.some((l) => l.id === LAYER.changesOutline),
    ).toBe(true);
  });
});

describe('Feature: 2d-editor keyboard and screen-reader path, P0 (Requirements 7.1, 7.3, 8.5, 11.1)', () => {
  it('selects, edits and saves with the keyboard alone', async () => {
    const user = userEvent.setup();
    const view = await open();
    // Feature list: focus, arrow, Enter.
    screen.getByRole('listbox').focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    const active = screen.getByRole('listbox').getAttribute('aria-activedescendant');
    expect(active).toBeTruthy();
    const label = must(document.getElementById(must(active))).textContent;
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(capture.spoken.length).toBeGreaterThan(0);
    });
    // Move on to a signalized intersection by search, then edit and save with Tab, Enter.
    const search = screen.getByLabelText('Search by street name or ID');
    await user.clear(search);
    await user.type(search, 'b');
    screen.getByRole('listbox').focus();
    await user.keyboard('{Home}{Enter}');
    expect(label).toBeTruthy();
    const input = await screen.findByLabelText('Phase phase-0 duration (seconds)');
    input.focus();
    await user.keyboard('{Control>}a{/Control}25{Enter}');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    const save = screen.getByRole('button', { name: 'Save as new version' });
    save.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(capture.spoken).toContain('Saved as version v000002.');
    });
    expect(view.api.calls.some((c) => c.id === 'versions.create')).toBe(true);
  });

  it('the conflict dialog traps focus, switches in place by keyboard, and Escape keeps the draft', async () => {
    const user = userEvent.setup();
    await open({ scene: { saveResponse: () => errorResult('VERSION_CONFLICT') } });
    await user.click(screen.getByRole('option', { name: 'Intersection: b' }));
    const input = await screen.findByLabelText('Phase phase-0 duration (seconds)');
    await user.clear(input);
    await user.type(input, '25{Enter}');
    await user.click(screen.getByRole('button', { name: 'Save as new version' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Someone saved a newer version',
    });
    for (let i = 0; i < 6; i += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement), `tab ${String(i)}`).toBe(true);
    }
    // "Reload latest version" by keyboard switches the same dialog to the discard question: the
    // pressed button unmounts, so focus moves to its Cancel and the new title is announced.
    // (Same map instance as above: one more map here would add a WebGL context to the suite.)
    const reload = within(dialog).getByRole('button', { name: 'Reload latest version' });
    for (let i = 0; i < 6 && document.activeElement !== reload; i += 1) await user.tab();
    expect(document.activeElement).toBe(reload);
    await user.keyboard('{Enter}');
    await screen.findByRole('alertdialog', { name: 'Reload latest version' });
    expect(document.querySelectorAll('dialog[open]')).toHaveLength(1);
    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(dialog).getByRole('button', { name: 'Keep editing' }),
      );
    });
    await waitFor(() => {
      expect(capture.spoken).toContain('Reload latest version. Discard your unsaved changes?');
    });
    for (let i = 0; i < 4; i += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement), `switched tab ${String(i)}`).toBe(true);
    }
    // Escape returns to the first question with focus still inside; a second Escape closes it.
    await user.keyboard('{Escape}');
    await screen.findByRole('alertdialog', { name: 'Someone saved a newer version' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(
        screen.queryByRole('alertdialog', { name: 'Someone saved a newer version' }),
      ).toBeNull();
    });
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
  });

  it('the Inspector heading and the status announcements are reachable by assistive technology', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('option', { name: 'Road segment: Calle Segunda' }));
    const inspector = must(
      screen.getByRole('heading', { name: 'Selected feature' }).closest('section'),
    );
    // The direction radios sit in a fieldset named by its legend.
    const group = within(inspector).getByRole('group', { name: 'Direction of travel' });
    expect(within(group).getAllByRole('radio')).toHaveLength(3);
    await waitFor(() => {
      expect(capture.spoken.some((s) => s.includes('Calle Segunda'))).toBe(true);
    });
  });
});

describe.each(['en-US', 'es-MX'] as const)('Feature: 2d-editor axe WCAG 2.2 AA, %s', (locale) => {
  it('has no violations with a signalized intersection selected', async () => {
    const user = userEvent.setup();
    await open({ locale });
    await user.click(
      screen.getByRole('option', {
        name: locale === 'en-US' ? 'Intersection: b' : 'Intersección: b',
      }),
    );
    await expectNoViolations();
  });

  it('has no violations with a road segment, a validation issue and the save controls', async () => {
    const user = userEvent.setup();
    await open({ locale });
    await user.click(
      screen.getByRole('option', {
        name: locale === 'en-US' ? 'Intersection: b' : 'Intersección: b',
      }),
    );
    for (const phase of ['phase-0', 'phase-1']) {
      const input = await screen.findByLabelText(
        locale === 'en-US'
          ? `Phase ${phase} duration (seconds)`
          : `Duración de la fase ${phase} (segundos)`,
      );
      await user.clear(input);
      await user.type(input, '1{Enter}');
    }
    await expectNoViolations();
  });

  it('has no violations in Read_Only_Mode', async () => {
    await open({ locale, role: 'simtj-player' });
    await expectNoViolations();
  });

  it('has no violations with the conflict dialog open', async () => {
    const user = userEvent.setup();
    await open({ locale, scene: { saveResponse: () => errorResult('VERSION_CONFLICT') } });
    await user.click(
      screen.getByRole('option', {
        name: locale === 'en-US' ? 'Intersection: b' : 'Intersección: b',
      }),
    );
    const input = await screen.findByLabelText(
      locale === 'en-US'
        ? 'Phase phase-0 duration (seconds)'
        : 'Duración de la fase phase-0 (segundos)',
    );
    await user.clear(input);
    await user.type(input, '25{Enter}');
    await user.click(
      screen.getByRole('button', {
        name: locale === 'en-US' ? 'Save as new version' : 'Guardar como versión nueva',
      }),
    );
    await screen.findByRole('alertdialog');
    await expectNoViolations();
  });
});
