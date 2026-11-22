// The Places summary and dialog (modal lists). Behind a scripted Api_Client (a labeled fake); jsdom
// with the dialog polyfill of `renderEditor`. Covers the summary, open and close with focus return,
// edits through the existing zone events, the Save button in the footer, a read-only role, a single
// modal at a time, a map link that closes the dialog and a Back chip that reopens the same row, and
// axe in both locales.
import type { Role } from '@simtj/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDialogBridge } from '../shared-ui/dialog-bridge';
import { captureAnnouncements, renderEditor } from '../testing/render';
import { closePlaces, expandPlace, openPlaces, placeRow } from '../testing/places';

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
  act(() => {
    resetDialogBridge();
  });
});

async function open(role: Role = 'simtj-admin'): Promise<void> {
  renderEditor({ role }, capture.spoken);
  await screen.findByRole('list', { name: 'Places in the active set' });
}
const opener = (name = 'Edit places'): HTMLElement => {
  const [first] = screen.getAllByRole('button', { name });
  if (first === undefined) throw new Error(`no ${name}`);
  return first;
};
async function axeViolations(): Promise<string[]> {
  const results = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

describe('inline summary', () => {
  it('counts the places inside and outside and has the button, not a per-place form', async () => {
    await open();
    expect(screen.getByTestId('places-summary').textContent).toBe(
      '2 places: 1 inside the area, 1 outside',
    );
    expect(opener()).toBeTruthy();
    expect(screen.queryByLabelText('Zone to edit')).toBeNull();
    expect(screen.queryByLabelText('Zone name')).toBeNull();
    // "Draw a new place" stays inline as the main map action.
    expect(screen.getByRole('button', { name: 'Draw zone' })).toBeTruthy();
  });
  it('a role that cannot draw gets "View places", a read-only table', async () => {
    const user = userEvent.setup();
    await open('simtj-player');
    const dialog = await openPlaces(user, true);
    expect(within(dialog).queryAllByRole('textbox')).toHaveLength(0);
    expect(within(dialog).queryByRole('button', { name: /^Delete / })).toBeNull();
    expect(within(dialog).getByText("View only. Your role can't change places.")).toBeTruthy();
  });
});

describe('dialog', () => {
  it('opens as a modal with a table, Done and Escape return focus to the opener', async () => {
    const user = userEvent.setup();
    await open();
    const dialog = await openPlaces(user);
    expect(within(dialog).getByRole('table', { name: 'Places' })).toBeTruthy();
    expect(within(dialog).getByRole('columnheader', { name: 'Type' })).toBeTruthy();
    await closePlaces(user, dialog);
    expect(document.activeElement).toBe(opener());
    await user.click(opener());
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(opener());
  });

  it('rename, type, link and delete go through the zone events and show in the summary', async () => {
    const user = userEvent.setup();
    await open();
    const dialog = await openPlaces(user);
    const row = placeRow(dialog, 'zone-centro');
    await user.type(within(row).getByRole('textbox'), ' Norte');
    expect(within(dialog).getByText('Unsaved zone changes')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Save places' })).toBeTruthy();
    await user.selectOptions(within(row).getByRole('combobox'), 'SURROUNDING');
    await closePlaces(user, dialog);
    expect(screen.getByTestId('places-summary').textContent).toBe(
      '2 places: 0 inside the area, 2 outside',
    );
    const again = await openPlaces(user);
    await user.click(within(again).getByRole('button', { name: /^Delete .* Norte$/ }));
    await closePlaces(user, again);
    expect(screen.getByTestId('places-summary').textContent).toBe(
      '1 places: 0 inside the area, 1 outside',
    );
  });

  it('shows the roads of an outside place and the corner coordinates under Details', async () => {
    const user = userEvent.setup();
    await open();
    const dialog = await openPlaces(user);
    await expandPlace(user, dialog, 'zone-otay');
    expect(
      within(dialog).getByRole('list', { name: /^Entrance and exit road segments of / }),
    ).toBeTruthy();
    expect(within(dialog).getByRole('list', { name: 'Edit vertices' })).toBeTruthy();
  });

  it('does not open over another open dialog', async () => {
    const user = userEvent.setup();
    await open();
    const other = document.createElement('dialog');
    other.setAttribute('open', '');
    other.setAttribute('aria-label', 'Other');
    document.body.append(other);
    await user.click(opener());
    expect(screen.queryByRole('dialog', { name: 'Places' })).toBeNull();
    other.remove();
    await user.click(opener());
    expect(screen.getByRole('dialog', { name: 'Places' })).toBeTruthy();
  });

  it('a place link closes the dialog, announces the place and leaves a Back chip for the same row', async () => {
    const user = userEvent.setup();
    await open();
    const dialog = await openPlaces(user);
    await user.click(within(placeRow(dialog, 'zone-otay')).getByRole('button', { name: /^Show / }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(capture.spoken.some((s) => s.includes('Otay'))).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Back to Places' }));
    const again = await screen.findByRole('dialog', { name: 'Places' });
    expect(document.activeElement?.closest('[data-row-key]')?.getAttribute('data-row-key')).toBe(
      'zone-otay',
    );
    expect(again).toBeTruthy();
  });
});

describe('axe in both locales', () => {
  it.each([
    ['en-US', 'Edit places'],
    ['es-MX', 'Editar lugares'],
  ] as const)('%s: the open dialog has no serious violations', async (locale, label) => {
    const user = userEvent.setup();
    renderEditor({ locale, role: 'simtj-admin' }, capture.spoken);
    const [button] = await screen.findAllByRole('button', { name: label });
    await user.click(button as HTMLElement);
    const dialog = await screen.findByRole('dialog');
    await expandPlace(user, dialog, 'zone-otay');
    expect(await axeViolations()).toEqual([]);
  });
});
