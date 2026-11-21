// Requirement 28: the visual editing shell. Component tests over the real EditorView with the
// labeled fake Api_Client of `testing/render`.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { toolForKey } from './panels/tool-context';
import { captureAnnouncements, renderEditor } from './testing/render';
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});
async function open(): Promise<void> {
  renderEditor({}, capture.spoken);
  await screen.findByRole('listbox');
}
describe('Feature: 2d-editor visual shell (Requirement 28)', () => {
  it('renders the tool rail with aria-pressed and selects a tool by shortcut', async () => {
    const user = userEvent.setup();
    await open();
    const rail = screen.getByRole('navigation', { name: 'Editing tools' });
    const pointer = within(rail).getByRole('button', { name: /Pointer/ });
    expect(pointer.getAttribute('aria-pressed')).toBe('true');
    await user.click(within(rail).getByRole('button', { name: /Signals/ }));
    expect(
      within(rail)
        .getByRole('button', { name: /Signals/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(pointer.getAttribute('aria-pressed')).toBe('false');
    await user.click(screen.getByRole('listbox'));
    await user.keyboard('t');
    expect(
      within(rail)
        .getByRole('button', { name: /Routes/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
  });
  it('shows the mode chip, the Apply changes control and an empty Results area', async () => {
    await open();
    expect(screen.getByTestId('mode-chip').textContent).toBe('Editing');
    expect(screen.getByRole('button', { name: 'Apply changes' })).toBeTruthy();
    const results = screen.getByTestId('results-empty');
    expect(within(results).getByText(/appear after you run the simulation/)).toBeTruthy();
    // The mockup's projections are placeholders, never numbers: no digit, no cost or flow figure.
    expect(results.textContent).not.toMatch(/\d|cost|flow|veh|MXN|\$/i);
    expect(within(results).getAllByText('Available after simulating')).toHaveLength(2);
  });
  it('shows lane and speed edits disabled with "Coming soon" for a selected road segment', async () => {
    const user = userEvent.setup();
    await open();
    const options = screen.getAllByRole('option');
    const edge = options.find((o) => /Road segment/.test(o.textContent));
    await user.click(edge ?? screen.getByRole('listbox'));
    const soon = screen.getAllByRole('button', { name: 'Coming soon' });
    expect(soon).toHaveLength(2);
    for (const b of soon) expect((b as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('heading', { name: 'SUMO baseline' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Modification' })).toBeTruthy();
  });
  it('toolForKey ignores modified keys and text fields', () => {
    const base = { ctrlKey: false, metaKey: false, altKey: false, target: null };
    expect(toolForKey({ ...base, key: 'd' })).toBe('directions');
    expect(toolForKey({ ...base, key: 'd', metaKey: true })).toBeNull();
    expect(toolForKey({ ...base, key: 'x' })).toBeNull();
    const input = document.createElement('input');
    expect(toolForKey({ ...base, key: 'd', target: input })).toBeNull();
  });
});
