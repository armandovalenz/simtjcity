// Requirement 32: the context menu in the real editor (providers, reducer, Inspector) on a labeled
// FakeMap, a MapPort fake that records handlers and lets a test emit pointer events (the real
// MapLibre right-click and right-drag are in `context-menu.browser.test.tsx`). A scripted Api_Client
// and fetch stand in for the services; nothing is saved, so "undoable" is checked through the
// Toolbar's Undo button and the Inspector's state line.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHelperBridge, type HelperBridge } from '../../../shared/helper';
import { createFakeMap, type FakeMap } from '../map/testing/fake-map';
import type { RenderedFeature } from '../map/map-port';
import { captureAnnouncements, renderEditor, type RenderOptions } from '../testing/render';
const holder = vi.hoisted((): { map: unknown } => ({ map: null }));
vi.mock('../map/use-layer-group', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../map/use-layer-group')>()),
  useMapPort: () => holder.map,
}));
let fake: FakeMap;
let rendered: Record<string, string>;
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  fake = createFakeMap();
  // Stand-in for what MapLibre would report under the pointer, by layer: `layer id -> feature id`.
  rendered = {};
  (fake as { queryRenderedFeatures?: unknown }).queryRenderedFeatures = (
    _point: unknown,
    options: { layers: readonly string[] },
  ): RenderedFeature[] =>
    options.layers.flatMap((layer) =>
      rendered[layer] === undefined
        ? []
        : [{ layer: { id: layer }, properties: { fid: rendered[layer] } }],
    );
  holder.map = fake;
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
  holder.map = null;
});
async function open(o: RenderOptions = {}): Promise<void> {
  renderEditor(o, capture.spoken);
  await screen.findByRole('listbox', {
    name: /road segments and intersections you can edit|tramos de calle/i,
  });
}
const menu = (): HTMLElement => screen.getByRole('menu', { name: /Actions|Acciones/ });
const item = (name: RegExp | string): HTMLElement => within(menu()).getByRole('menuitem', { name });
const inspector = (): HTMLElement => {
  const el = document.querySelector<HTMLElement>('section[aria-labelledby="ed-inspector-h"]');
  if (el === null) throw new Error('no inspector');
  return el;
};
const stateLine = (): string | null =>
  within(inspector()).getByText(/^(Planned state|Estado propuesto)$/).nextElementSibling
    ?.textContent ?? null;
const select = async (name: RegExp): Promise<HTMLElement> => {
  const option = screen.getByRole('option', { name });
  await userEvent.setup().click(option);
  return option;
};
// Pointer positions: a point on each fixture feature (junction a at -117.000, E from a to b).
const ON_EDGE_L = { lng: -116.9985, lat: 32.5 };
const ON_EDGE_E = { lng: -116.9995, lat: 32.5 };
const ON_JUNCTION_A = { lng: -117.0, lat: 32.5 };
const ON_JUNCTION_B = { lng: -116.999, lat: 32.5 };
function press(
  at: { lng: number; lat: number },
  options: { button?: number; down?: { x: number; y: number }; up?: { x: number; y: number } } = {},
): { prevent: ReturnType<typeof vi.fn> } {
  const prevent = vi.fn();
  const button = options.button ?? 2;
  const down = options.down ?? { x: 100, y: 80 };
  const up = options.up ?? down;
  fake.emit('mousedown', { lngLat: at, point: down, originalEvent: { button } });
  fake.emit('contextmenu', {
    lngLat: at,
    point: down,
    originalEvent: { button, preventDefault: prevent },
  });
  fake.emit('mouseup', {
    lngLat: at,
    point: up,
    originalEvent: { button, clientX: up.x, clientY: up.y },
  });
  return { prevent };
}
describe('Feature: 2d-editor context menu, mouse (Requirements 32.1 to 32.3)', () => {
  it('a right-click on a road segment selects it and opens the menu at the pointer', async () => {
    await open();
    const { prevent } = press(ON_EDGE_L);
    await screen.findByRole('menu');
    expect(within(inspector()).getByText('Calle Segunda')).toBeTruthy();
    expect(menu().style.left).toBe('100px');
    expect(menu().style.top).toBe('80px');
    expect(prevent).toHaveBeenCalled();
    expect(
      within(menu())
        .getAllByRole('menuitem')
        .map((el) => el.getAttribute('data-action')),
    ).toEqual(['reverse', 'makeTwoWay', 'zoomTo']);
  });
  it('a right-press that moves 4 px or more is a drag: no menu, nothing selected', async () => {
    await open();
    press(ON_EDGE_L, { down: { x: 100, y: 80 }, up: { x: 104, y: 80 } });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(within(inspector()).queryByText('Calle Segunda')).toBeNull();
    press(ON_EDGE_L, { down: { x: 100, y: 80 }, up: { x: 102, y: 82 } });
    await screen.findByRole('menu');
  });
  it('a left-click or a release without a press opens nothing', async () => {
    await open();
    press(ON_EDGE_L, { button: 0 });
    fake.emit('mouseup', {
      lngLat: ON_EDGE_L,
      point: { x: 1, y: 1 },
      originalEvent: { button: 2, clientX: 1, clientY: 1 },
    });
    expect(screen.queryByRole('menu')).toBeNull();
  });
  it('a right-click on empty map closes an open menu and opens none, leaving the browser menu alone', async () => {
    await open();
    press(ON_EDGE_L);
    await screen.findByRole('menu');
    const { prevent } = press({ lng: -116.9, lat: 32.6 });
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
    expect(prevent).not.toHaveBeenCalled();
  });
  it('hits a bus stop marker before the road segment under it', async () => {
    await open();
    rendered['ed-stops'] = 'stop-b';
    press(ON_EDGE_L);
    await screen.findByRole('menu');
    expect(
      within(menu())
        .getAllByRole('menuitem')
        .map((el) => el.getAttribute('data-action')),
    ).toEqual(['editStop', 'removeFromRoute']);
    expect(capture.spoken.some((text) => text.startsWith('Bus stop stop-b selected'))).toBe(true);
  });
  it('hits a zone or trip line when no road segment is under the pointer', async () => {
    await open();
    rendered['ed-zones-internal-outline'] = 'zone-centro';
    press({ lng: -116.9, lat: 32.6 });
    await screen.findByRole('menu');
    expect(
      within(menu())
        .getAllByRole('menuitem')
        .map((el) => el.getAttribute('data-action')),
    ).toEqual(['editZone', 'showTrips']);
    // A zone is selected by its action, not by the click: selecting it would move the camera.
    expect(fake.fits).toHaveLength(0);
    rendered['ed-zones-internal-outline'] = '';
    delete rendered['ed-zones-internal-outline'];
    rendered['ed-desire-solid'] = 'line-1';
    press({ lng: -116.9, lat: 32.6 });
    await waitFor(() => {
      expect(
        within(menu())
          .getAllByRole('menuitem')
          .map((el) => el.getAttribute('data-action')),
      ).toEqual(['editLine', 'showTrips']);
    });
  });
  it('closes when the map moves or zooms', async () => {
    await open();
    press(ON_EDGE_L);
    await screen.findByRole('menu');
    fake.emit('move');
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
  });
  it('closes on a press outside the menu', async () => {
    await open();
    press(ON_EDGE_L);
    await screen.findByRole('menu');
    await userEvent.setup().click(document.body);
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
  });
  it('closes when another item is selected', async () => {
    await open();
    press(ON_EDGE_L);
    await screen.findByRole('menu');
    // A selection from the Feature_List (a click, without the press that would close the menu).
    fireEvent.click(screen.getByRole('option', { name: /^Intersection: a/ }));
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
  });
  it('closes when the tool changes', async () => {
    await open();
    press(ON_EDGE_L);
    await screen.findByRole('menu');
    fireEvent.keyDown(document.querySelector('section[aria-labelledby="ed-title"]') as Element, {
      key: 'd',
    });
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
  });
});
describe('Feature: 2d-editor context menu, keyboard (Requirements 32.8, 32.9)', () => {
  it('the menu key opens the menu of the selected road segment and Escape returns focus', async () => {
    await open();
    const option = await select(/^Road segment: Calle Segunda/);
    option.focus();
    fireEvent.keyDown(option, { key: 'ContextMenu' });
    await screen.findByRole('menu');
    expect(document.activeElement).toBe(item('Reverse direction'));
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('listbox', { name: /road segments/i }));
    // Escape closed only the menu: the selection stays.
    expect(within(inspector()).getByText('Calle Segunda')).toBeTruthy();
  });
  it('Shift+F10 opens it too, under the Inspector heading when the item is not on screen', async () => {
    await open();
    const option = await select(/^Road segment: Calle Segunda/);
    fireEvent.keyDown(option, { key: 'F10', shiftKey: true });
    await screen.findByRole('menu');
    const heading = document.getElementById('ed-inspector-h') as HTMLElement;
    expect(menu().style.left).toBe(`${String(heading.getBoundingClientRect().left)}px`);
  });
  it('opens next to the item when the map shows it', async () => {
    fake.getCanvasContainer().getBoundingClientRect = () => new DOMRect(300, 200, 600, 400);
    (fake as { project?: unknown }).project = () => ({ x: 50, y: 60 });
    await open();
    const option = await select(/^Road segment: Calle Segunda/);
    fireEvent.keyDown(option, { key: 'ContextMenu' });
    await screen.findByRole('menu');
    expect(menu().style.left).toBe('350px');
    expect(menu().style.top).toBe('260px');
  });
  it('does nothing with nothing selected, and leaves a text field its own menu key', async () => {
    await open();
    const root = document.querySelector('section[aria-labelledby="ed-title"]') as Element;
    fireEvent.keyDown(root, { key: 'ContextMenu' });
    expect(screen.queryByRole('menu')).toBeNull();
    await select(/^Road segment: Calle Segunda/);
    const field =
      within(root as HTMLElement).getAllByRole('searchbox')[0] ?? document.createElement('input');
    fireEvent.keyDown(field, { key: 'ContextMenu' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
  it('moves with Up, Down, Home and End, and names the reason of a disabled item', async () => {
    await open();
    const option = await select(/^Road segment: Avenida Revolución/);
    fireEvent.keyDown(option, { key: 'ContextMenu' });
    await screen.findByRole('menu');
    const press = (key: string): void => {
      fireEvent.keyDown(document.activeElement as Element, { key });
    };
    // A two-way road segment: Reverse is disabled but focusable, with its reason as description.
    const reverse = item('Reverse direction');
    expect(reverse.getAttribute('aria-disabled')).toBe('true');
    const reason = document.getElementById(reverse.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toBe(
      'A two-way road segment has no direction to reverse. Make it one-way first.',
    );
    expect(document.activeElement).toBe(item('Make one-way'));
    press('ArrowDown');
    expect(document.activeElement).toBe(item('Zoom to'));
    press('ArrowDown');
    expect(document.activeElement).toBe(reverse);
    press('End');
    expect(document.activeElement).toBe(item('Zoom to'));
    press('ArrowUp');
    expect(document.activeElement).toBe(item('Make one-way'));
    press('Home');
    expect(document.activeElement).toBe(reverse);
    // Enter on a disabled item runs nothing and keeps the menu open.
    fireEvent.click(reverse);
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(stateLine()).toBe('Two-way');
  });
});
describe('Feature: 2d-editor context menu actions are edits (Requirements 32.6, 32.7)', () => {
  const undo = async (): Promise<void> => {
    await userEvent.setup().click(screen.getByRole('button', { name: 'Undo' }));
  };
  it('Reverse direction reverses a one-way road segment and one Undo restores it', async () => {
    await open();
    const option = await select(/^Road segment: Calle Segunda/);
    expect(stateLine()).toBe('One-way (forward)');
    fireEvent.keyDown(option, { key: 'ContextMenu' });
    await screen.findByRole('menu');
    await userEvent.setup().click(item('Reverse direction'));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(stateLine()).toBe('One-way (reverse)');
    expect(capture.spoken.some((s) => s.startsWith('Change recorded'))).toBe(true);
    await undo();
    expect(stateLine()).toBe('One-way (forward)');
  });
  it('Make two-way and Make one-way set the direction and undo', async () => {
    await open();
    const user = userEvent.setup();
    const l = await select(/^Road segment: Calle Segunda/);
    fireEvent.keyDown(l, { key: 'ContextMenu' });
    await user.click(await screen.findByRole('menuitem', { name: 'Make two-way' }));
    expect(stateLine()).toBe('Two-way');
    await undo();
    expect(stateLine()).toBe('One-way (forward)');
    const e = await select(/^Road segment: Avenida Revolución/);
    fireEvent.keyDown(e, { key: 'ContextMenu' });
    await user.click(await screen.findByRole('menuitem', { name: 'Make one-way' }));
    expect(stateLine()).toBe('One-way (forward)');
    await undo();
    expect(stateLine()).toBe('Two-way');
  });
  it('Add traffic signal, then Undo add, are edits that undo', async () => {
    await open();
    const user = userEvent.setup();
    press(ON_JUNCTION_A);
    await user.click(await screen.findByRole('menuitem', { name: 'Add traffic signal' }));
    expect(stateLine()).toBe('Traffic signal, added in this draft');
    press(ON_JUNCTION_A);
    expect(
      within(await screen.findByRole('menu'))
        .getAllByRole('menuitem')
        .map((el) => el.getAttribute('data-action')),
    ).toEqual(['undoAddSignal', 'zoomTo']);
    await user.click(item('Undo add'));
    expect(stateLine()).toBe('No traffic signal');
    await undo();
    expect(stateLine()).toBe('Traffic signal, added in this draft');
  });
  it('Remove traffic signal removes a base signal; Edit timing moves focus into the signal controls', async () => {
    await open();
    const user = userEvent.setup();
    press(ON_JUNCTION_B);
    await user.click(await screen.findByRole('menuitem', { name: 'Edit timing' }));
    await waitFor(() => {
      const controls = document.getElementById('ed-signal-controls');
      expect(controls?.contains(document.activeElement)).toBe(true);
    });
    press(ON_JUNCTION_B);
    await user.click(await screen.findByRole('menuitem', { name: 'Remove traffic signal' }));
    expect(stateLine()).toBe('No traffic signal, removed in this draft');
    await undo();
    expect(stateLine()).toMatch(/^Traffic signal/);
  });
  it('shows an edit as disabled for a role that cannot save, with the permission reason', async () => {
    await open({ role: 'simtj-player' });
    press(ON_EDGE_L);
    await screen.findByRole('menu');
    const reverse = item('Reverse direction');
    expect(reverse.getAttribute('aria-disabled')).toBe('true');
    expect(
      document.getElementById(reverse.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe("Your role can't make this change.");
    fireEvent.click(reverse);
    expect(stateLine()).toBe('One-way (forward)');
  });
  it('disables an edit outside the study area with that reason', async () => {
    await open();
    press({ lng: -116.9975, lat: 32.5 });
    await screen.findByRole('menu');
    expect(
      document.getElementById(item('Reverse direction').getAttribute('aria-describedby') ?? '')
        ?.textContent,
    ).toBe('This is outside the study area, so it cannot be edited.');
  });
  it('Zoom to fits the road segment and announces it', async () => {
    await open();
    press(ON_EDGE_L);
    await userEvent.setup().click(await screen.findByRole('menuitem', { name: 'Zoom to' }));
    expect(fake.fits.length).toBeGreaterThan(0);
    expect(capture.spoken.some((s) => s.startsWith('Zoomed to road segment Calle Segunda'))).toBe(
      true,
    );
  });
});
describe('Feature: 2d-editor context menu Ask Spín (Requirement 32.10)', () => {
  const composed = (bridge: HelperBridge): Array<{ text: string; edges: readonly string[] }> => {
    const seen: Array<{ text: string; edges: readonly string[] }> = [];
    bridge.subscribeCompose((request) => {
      // The context Spín holds at the moment the message is prepared.
      seen.push({ text: request.text, edges: bridge.snapshot().selectedEdgeIds ?? [] });
    });
    return seen;
  };
  it('opens a submenu with the prepared questions; picking one selects first, then composes', async () => {
    const bridge = createHelperBridge();
    const seen = composed(bridge);
    await open({ helperBridge: bridge });
    press(ON_EDGE_L);
    const spin = await screen.findByRole('menuitem', { name: /Ask Spín/ });
    expect(spin.getAttribute('aria-haspopup')).toBe('menu');
    expect(spin.getAttribute('aria-expanded')).toBe('false');
    spin.focus();
    fireEvent.keyDown(spin, { key: 'ArrowRight' });
    const sub = await screen.findByRole('menu', { name: 'Questions for Spín' });
    expect(spin.getAttribute('aria-expanded')).toBe('true');
    const prompts = within(sub).getAllByRole('menuitem');
    expect(prompts.map((p) => p.textContent)).toEqual([
      'Explain road segment Calle Segunda: lanes, speed limit and direction.',
      'Propose making road segment Calle Segunda one-way in the opposite direction.',
      'Which transit routes use road segment Calle Segunda?',
      'What edits could reduce delay around road segment Calle Segunda? Propose options I can review.',
    ]);
    await waitFor(() => {
      expect(document.activeElement).toBe(prompts[0]);
    });
    fireEvent.keyDown(prompts[0] as Element, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(prompts[1]);
    fireEvent.keyDown(prompts[1] as Element, { key: 'ArrowLeft' });
    expect(screen.queryByRole('menu', { name: 'Questions for Spín' })).toBeNull();
    expect(document.activeElement).toBe(spin);
    fireEvent.keyDown(spin, { key: 'ArrowRight' });
    const again = within(
      await screen.findByRole('menu', { name: 'Questions for Spín' }),
    ).getAllByRole('menuitem');
    fireEvent.click(again[1] as Element);
    expect(seen).toEqual([
      {
        text: 'Propose making road segment Calle Segunda one-way in the opposite direction.',
        edges: ['L'],
      },
    ]);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(capture.spoken.some((s) => s.includes('Nothing was sent'))).toBe(true);
  });
  it('Escape in the submenu closes only the submenu', async () => {
    const bridge = createHelperBridge();
    await open({ helperBridge: bridge });
    press(ON_EDGE_L);
    const spin = await screen.findByRole('menuitem', { name: /Ask Spín/ });
    spin.focus();
    fireEvent.keyDown(spin, { key: 'ArrowRight' });
    const sub = await screen.findByRole('menu', { name: 'Questions for Spín' });
    fireEvent.keyDown(within(sub).getAllByRole('menuitem')[0] as Element, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Questions for Spín' })).toBeNull();
    expect(screen.getByRole('menu', { name: /Actions/ })).toBeTruthy();
  });
  it('an intersection with a signal asks about its timing', async () => {
    const bridge = createHelperBridge();
    const seen = composed(bridge);
    await open({ helperBridge: bridge });
    press(ON_JUNCTION_B);
    const spin = await screen.findByRole('menuitem', { name: /Ask Spín/ });
    fireEvent.click(spin);
    const sub = await screen.findByRole('menu', { name: 'Questions for Spín' });
    fireEvent.click(within(sub).getAllByRole('menuitem')[0] as Element);
    expect(seen.map((s) => s.text)).toEqual(['Explain the signal timing at intersection b.']);
  });
  it('has no Spín item without a Helper bridge', async () => {
    await open();
    press(ON_EDGE_L);
    await screen.findByRole('menu');
    expect(within(menu()).queryByRole('menuitem', { name: /Spín/ })).toBeNull();
  });
});
describe('Feature: 2d-editor context menu in Spanish (Requirement 32.12)', () => {
  it('shows the labels, a reason and the prompts in es-MX, without edge or junction', async () => {
    const bridge = createHelperBridge();
    await open({ locale: 'es-MX', helperBridge: bridge });
    press(ON_EDGE_E);
    await screen.findByRole('menu');
    expect(
      within(menu())
        .getAllByRole('menuitem')
        .map((el) => el.textContent.trim()),
    ).toEqual([
      expect.stringContaining('Invertir sentido'),
      expect.stringContaining('Hacer de un solo sentido'),
      'Preguntar a Spín',
      'Acercar a',
    ]);
    expect(menu().textContent).toContain(
      'Un tramo de doble sentido no tiene un sentido que invertir. Hazlo de un solo sentido primero.',
    );
    fireEvent.click(item(/Preguntar a Spín/));
    const sub = await screen.findByRole('menu', { name: 'Preguntas para Spín' });
    expect(within(sub).getAllByRole('menuitem')[0]?.textContent).toBe(
      'Explica el tramo de calle Avenida Revolución: carriles, límite de velocidad y sentido.',
    );
    expect(menu().textContent).not.toMatch(/\b(edge|junction)\b/i);
  });
});
