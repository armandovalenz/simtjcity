// Requirement 26: the network as SUMO understands it, in the side column (the map is
// supplementary, 26.7): the simplified-view note, the lane and junction details of the Inspector
// and the Feature_List, and axe over that view. A scripted Api_Client and fetch (labeled fakes);
// the layers themselves are covered by `overlay-geometry.test.ts` and the browser suite.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { smallGeometry } from './testing/geometry';
import { captureAnnouncements, renderEditor, type RenderOptions } from './testing/render';

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});

const WITH_GEOMETRY: RenderOptions = {
  scene: { fetchBodies: { networkGeometry: smallGeometry() } },
};

async function open(o: RenderOptions = {}): Promise<void> {
  renderEditor(o, capture.spoken);
  await screen.findByRole('listbox', {
    name: /road segments and intersections you can edit|tramos de calle/i,
  });
}
const inspector = (): HTMLElement => {
  const el = document.querySelector<HTMLElement>('section[aria-labelledby="ed-inspector-h"]');
  if (el === null) throw new Error('no inspector');
  return el;
};

describe('Feature: 2d-editor network without the SUMO geometry (Requirement 26.2)', () => {
  it('says the view is simplified, in en-US, and offers no lane switch', async () => {
    await open();
    expect(
      screen.getByText('Simplified view: this network revision does not include the SUMO geometry'),
    ).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Network view' })).toBeNull();
    expect(screen.queryByLabelText(/Show closed lanes/)).toBeNull();
  });

  it('says it in es-MX with the required wording', async () => {
    await open({ locale: 'es-MX' });
    expect(
      screen.getByText('Vista simplificada: esta revisión de red no incluye la geometría de SUMO'),
    ).toBeTruthy();
  });

  it('the Inspector still shows the lane count from the roads artifact, and says detail is missing', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('option', { name: /^Road segment: Avenida Revolución/ }));
    expect(within(inspector()).getByText('Lanes').nextElementSibling?.textContent).toBe('1');
    expect(
      within(inspector()).getByText('Lane details are not available in the simplified view.'),
    ).toBeTruthy();
  });
});

describe('Feature: 2d-editor network with the SUMO geometry (Requirements 26.4 to 26.7)', () => {
  it('shows no simplified note and describes the network in words', async () => {
    await open(WITH_GEOMETRY);
    expect(screen.queryByText(/Simplified view/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Network view' })).toBeTruthy();
    // Copy changed (scenario-setup-ux R2.5): the default summary counts intersections and road
    // segments; the SUMO lane and turn counts moved into the collapsed "Technical details" line.
    expect(screen.getByText(/^4 intersections and \d+ road segments in this area$/)).toBeTruthy();
    expect(screen.getByText('Technical details').closest('details')?.open).toBe(false);
    expect(
      screen.getByText('6 lanes and 2 turn movements, as SUMO reads the network.'),
    ).toBeTruthy();
  });

  it('the Feature_List names lanes per road segment and type and turns per intersection', async () => {
    await open(WITH_GEOMETRY);
    expect(
      screen.getByRole('option', { name: /^Road segment: Avenida Revolución.*Lanes: 2$/ }),
    ).toBeTruthy();
    expect(
      screen.getByRole('option', { name: /^Intersection: b\s+Traffic light, turn movements: 2$/ }),
    ).toBeTruthy();
  });

  it('a road segment shows lane count and each lane with width, speed and allowed classes', async () => {
    const user = userEvent.setup();
    await open(WITH_GEOMETRY);
    await user.click(screen.getByRole('option', { name: /^Road segment: Avenida Revolución/ }));
    const panel = within(inspector());
    expect(panel.getByText('Lanes').nextElementSibling?.textContent).toBe('2');
    const lanes = panel.getByRole('list', { name: 'Road segment E' });
    const rows = within(lanes)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(rows).toEqual([
      'Lane 0: 3.2 m wide, 50 km/h, allows private, passenger, bus, truck, taxi',
      'Lane 1: 3 m wide, 40 km/h, allows bus',
    ]);
  });

  it('the twin side of a two-way road segment lists its own lanes under its ID', async () => {
    const user = userEvent.setup();
    await open(WITH_GEOMETRY);
    await user.click(screen.getByRole('option', { name: /^Road segment: Avenida Revolución/ }));
    const twin = within(inspector()).getByRole('list', { name: 'Road segment -E' });
    expect(
      within(twin)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Lane 0: 3.2 m wide, 50 km/h, allows private, passenger, bus, truck, taxi']);
  });

  it('an intersection shows its control type, signal, and its turn movements', async () => {
    const user = userEvent.setup();
    await open(WITH_GEOMETRY);
    await user.click(screen.getByRole('option', { name: /^Intersection: b/ }));
    const panel = within(inspector());
    expect(panel.getByText('Control type').nextElementSibling?.textContent).toBe('Traffic light');
    expect(panel.getByText('Turn movements').nextElementSibling?.textContent).toBe('2');
    const rows = within(panel.getByRole('list', { name: 'Turn movement details' }))
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(rows).toEqual([
      'Right: from lane E_0 to lane L_0, traffic-light controlled',
      'Straight: from lane E_1 to lane L_0, traffic-light controlled',
    ]);
  });

  it('speaks es-MX in the same places', async () => {
    const user = userEvent.setup();
    await open({ ...WITH_GEOMETRY, locale: 'es-MX' });
    await user.click(screen.getByRole('option', { name: /^Tramo de calle: Avenida Revolución/ }));
    const lanes = within(inspector()).getByRole('list', { name: 'Tramo de calle E' });
    expect(within(lanes).getAllByRole('listitem')[1]?.textContent).toBe(
      'Carril 1: 3 m de ancho, 40 km/h, permite bus',
    );
  });

  it('the switch for closed and non-vehicle lanes is off by default and toggles with the keyboard', async () => {
    const user = userEvent.setup();
    await open(WITH_GEOMETRY);
    const box = screen.getByRole('checkbox', {
      name: 'Show closed lanes and lanes that are not for motor vehicles',
    });
    expect((box as HTMLInputElement).checked).toBe(false);
    box.focus();
    await user.keyboard(' ');
    expect((box as HTMLInputElement).checked).toBe(true);
  });

  it('axe finds no serious or critical violation over the lane and intersection details', async () => {
    const user = userEvent.setup();
    await open(WITH_GEOMETRY);
    await user.click(screen.getByRole('option', { name: /^Intersection: b/ }));
    const root = document.querySelector('section[aria-labelledby="ed-title"]') ?? document.body;
    const results = await axe.run(root, { rules: { 'color-contrast': { enabled: false } } });
    const serious = results.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    expect(serious.map((v) => v.id)).toEqual([]);
  });
});
