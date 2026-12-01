// Requirement 31.9, task 27.2: add and remove a traffic signal from the Inspector, by keyboard
// only, with undo, the screen-reader announcements, the copy of an added signal (no phase
// controls), the warning for a joined signal, its group reset and block, and the unknown case without geometry. The map-click
// path is in `map-tools.browser.test.tsx`. Api_Client and fetch are labeled fakes.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { smallGeometry } from '../testing/geometry';
import { must, smallRoads } from '../testing/fixtures';
import { indexOf } from '@simtj/scenario-engine/testing';
import { captureAnnouncements, renderEditor, type RenderOptions } from '../testing/render';
import { inspectorControls } from '../session/editor-state';
import { deriveControlAvailability } from '../session/control-permissions';
import { smallContext } from '../testing/fixtures';
import { removalNoteKey } from './SignalToggle';

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});
type User = ReturnType<typeof userEvent.setup>;

async function open(o: RenderOptions = {}): Promise<void> {
  renderEditor(o, capture.spoken);
  await screen.findByRole('listbox', {
    name: /road segments and intersections you can edit|tramos de calle/i,
  });
}
/** Keyboard only: focus the list and arrow down to the intersection, then Enter. */
async function selectIntersection(user: User, id: string): Promise<void> {
  const list = screen.getByRole('listbox');
  list.focus();
  for (let i = 0; i < 12; i += 1) {
    await user.keyboard('{ArrowDown}');
    const active = list.getAttribute('aria-activedescendant');
    const option = active === null ? null : document.getElementById(active);
    if (option?.textContent.includes(`Intersection: ${id}`) === true) break;
    if (option?.getAttribute('aria-label') === `Intersection: ${id}`) break;
  }
  await user.keyboard('{Enter}');
}
const inspector = (): HTMLElement =>
  must(document.querySelector<HTMLElement>('section[aria-labelledby="ed-inspector-h"]'));
const button = (name: string): HTMLElement => screen.getByRole('button', { name });
/** Intersections b and c are both signalized and share the program `tls-b`. */
const GROUP_SCENE = (): RenderOptions => {
  const roads = smallRoads();
  const features = roads.features.map((f) =>
    f.id === 'c' && f.properties.kind === 'junction'
      ? ({
          ...f,
          properties: {
            ...f.properties,
            signalized: true,
            signalPhases: [
              { phaseId: 'phase-0', durationSeconds: 20 },
              { phaseId: 'phase-1', durationSeconds: 20 },
            ],
          },
        } as typeof f)
      : f,
  );
  const grouped: typeof roads = { ...roads, features };
  const g = smallGeometry();
  return {
    scene: {
      fetchBodies: {
        roads: grouped,
        networkIdIndex: indexOf(grouped),
        networkGeometry: {
          ...g,
          junctions: g.junctions.map((j) =>
            j.junctionId === 'c' ? { ...j, tlsId: 'tls-b', signalized: true } : j,
          ),
        },
      },
    },
  };
};
const GEOMETRY_NOT_JOINED = (): RenderOptions => {
  const g = smallGeometry();
  return {
    scene: {
      fetchBodies: {
        networkGeometry: {
          ...g,
          junctions: g.junctions.map((j) => (j.junctionId === 'b' ? { ...j, tlsId: 'b' } : j)),
          connections: g.connections.map((c) => ({ ...c, tlsId: 'b' })),
        },
      },
    },
  };
};

describe('Feature: 2d-editor add and remove a traffic signal (Requirement 31.9)', () => {
  it('adds a signal at an intersection without one by keyboard, announces it and keeps focus', async () => {
    const user = userEvent.setup();
    await open();
    await selectIntersection(user, 'a');
    expect(within(inspector()).getByText('This intersection has no traffic signal.')).toBeTruthy();
    const add = button('Add traffic signal');
    add.focus();
    await user.keyboard('{Enter}');
    // The same button is now "Remove traffic signal" and still has focus.
    const remove = button('Remove traffic signal');
    expect(remove).toBe(add);
    expect(document.activeElement).toBe(remove);
    expect(capture.spoken).toContain('Change recorded. The draft has 1 changes.');
    expect(screen.getByTestId('status-pending').textContent).toBe('1 pending changes');
  });
  it('an added signal says it uses the default timing and offers no phase controls', async () => {
    const user = userEvent.setup();
    await open();
    await selectIntersection(user, 'a');
    await user.click(button('Add traffic signal'));
    const panel = within(inspector());
    expect(panel.getByText('Traffic signal, added in this draft')).toBeTruthy();
    expect(panel.getByText(/uses the simulator's default timing/)).toBeTruthy();
    expect(panel.getByText(/cannot be edited in this version/)).toBeTruthy();
    expect(panel.queryByRole('slider')).toBeNull();
    expect(panel.queryByRole('table', { name: 'Signal phases' })).toBeNull();
    expect(panel.queryByText(/phase-0/)).toBeNull();
  });
  it('removing an added signal cancels the addition, and undo and redo restore each step', async () => {
    const user = userEvent.setup();
    await open();
    await selectIntersection(user, 'a');
    await user.click(button('Add traffic signal'));
    await user.click(button('Remove traffic signal'));
    expect(screen.getByTestId('status-pending').textContent).toBe('No pending changes');
    expect(button('Add traffic signal')).toBeTruthy();
    await user.click(button('Undo'));
    expect(button('Remove traffic signal')).toBeTruthy();
    expect(capture.spoken).toContain('Last change undone.');
    await user.click(button('Redo'));
    expect(button('Add traffic signal')).toBeTruthy();
    expect(capture.spoken).toContain('Change restored.');
  });
  it('undo by keyboard shortcut removes an added signal again', async () => {
    const user = userEvent.setup();
    await open();
    await selectIntersection(user, 'a');
    await user.click(button('Add traffic signal'));
    // Focus leaves the text-field-like controls; the editor root handles Ctrl+Z.
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => {
      expect(button('Add traffic signal')).toBeTruthy();
    });
    expect(screen.getByTestId('status-pending').textContent).toBe('No pending changes');
  });
  it('removes the signal of the network by keyboard, drops the phase controls and offers a restore', async () => {
    const user = userEvent.setup();
    await open(GEOMETRY_NOT_JOINED());
    await selectIntersection(user, 'b');
    expect(await screen.findByRole('slider', { name: /Phase phase-0 duration/ })).toBeTruthy();
    const remove = button('Remove traffic signal');
    remove.focus();
    await user.keyboard(' ');
    const panel = within(inspector());
    expect(panel.getByText('No traffic signal, removed in this draft')).toBeTruthy();
    expect(panel.getByText(/Restore it to undo the removal/)).toBeTruthy();
    expect(panel.queryByRole('slider')).toBeNull();
    expect(document.activeElement).toBe(button('Restore traffic signal'));
    await user.keyboard('{Enter}');
    expect(button('Remove traffic signal')).toBeTruthy();
    expect(screen.getByTestId('status-pending').textContent).toBe('No pending changes');
    expect(await screen.findByRole('slider', { name: /Phase phase-0 duration/ })).toBeTruthy();
  });
  it('a joined signal can be removed: a warning describes the reset, and the removal is recorded', async () => {
    const user = userEvent.setup();
    // The shipped geometry fixture names the program of b "tls-b", so it is not b's own.
    await open({ scene: { fetchBodies: { networkGeometry: smallGeometry() } } });
    await selectIntersection(user, 'b');
    const remove = button('Remove traffic signal');
    expect(remove.getAttribute('aria-disabled')).toBeNull();
    const note = must(document.getElementById(must(remove.getAttribute('aria-describedby'))));
    expect(note.textContent).toMatch(/Warning: .*shared with other intersections/);
    expect(note.textContent).toMatch(/resets the shared timing .* default program/);
    expect(note.textContent).not.toMatch(/junction|edge/i);
    remove.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('status-pending').textContent).toBe('1 pending changes');
  });
  it('removing one signal of a group resets the others: announced, no stale phases, no editing', async () => {
    const user = userEvent.setup();
    await open(GROUP_SCENE());
    await selectIntersection(user, 'b');
    await user.keyboard('{Tab}');
    const remove = button('Remove traffic signal');
    remove.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('status-pending').textContent).toBe('1 pending changes');
    expect(
      capture.spoken.some((m) => /1 other intersections .* default timing program/.test(m)),
    ).toBe(true);
    await selectIntersection(user, 'c');
    const panel = within(inspector());
    const reset = panel.getByTestId('signal-reset-note');
    expect(reset.textContent).toMatch(/timing of this traffic signal will be reset/);
    expect(reset.textContent).toMatch(/new phases are not known until the run/);
    expect(panel.queryByRole('slider')).toBeNull();
    expect(panel.queryByRole('textbox')).toBeNull();
    expect(panel.queryByText('phase-0')).toBeNull();
    // Undo returns the editable timing.
    await user.keyboard('{Control>}z{/Control}');
    expect(await screen.findByRole('slider', { name: /Phase phase-0 duration/ })).toBeTruthy();
  });
  it('a group mate with timing edits blocks the removal with a reason, still focusable', async () => {
    const user = userEvent.setup();
    await open(GROUP_SCENE());
    await selectIntersection(user, 'c');
    const input = screen.getByRole('textbox', { name: /Phase phase-0 duration/ });
    await user.clear(input);
    await user.type(input, '30{Enter}');
    expect(screen.getByTestId('status-pending').textContent).toBe('1 pending changes');
    await user.click(screen.getByRole('option', { name: /Intersection: b/ }));
    const remove = button('Remove traffic signal');
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    expect((remove as HTMLButtonElement).disabled).toBe(false);
    const note = must(document.getElementById(must(remove.getAttribute('aria-describedby'))));
    expect(note.textContent).toMatch(/have timing edits/);
    remove.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('status-pending').textContent).toBe('1 pending changes');
  });
  it('without the lane geometry the editor says it cannot tell, and still allows the removal', async () => {
    const user = userEvent.setup();
    await open();
    await selectIntersection(user, 'b');
    const remove = button('Remove traffic signal');
    expect(remove.getAttribute('aria-disabled')).toBeNull();
    const note = must(document.getElementById(must(remove.getAttribute('aria-describedby'))));
    expect(note.textContent).toMatch(/cannot tell whether this traffic signal is shared/);
    await user.click(remove);
    expect(screen.getByTestId('status-pending').textContent).toBe('1 pending changes');
  });
  it('speaks Spanish and never says junction or edge', async () => {
    const user = userEvent.setup();
    await open({ locale: 'es-MX' });
    const list = screen.getByRole('listbox');
    list.focus();
    await user.click(await screen.findByRole('option', { name: /Intersección: a/ }));
    expect(button('Agregar semáforo')).toBeTruthy();
    await user.click(button('Agregar semáforo'));
    expect(button('Quitar semáforo')).toBeTruthy();
    expect(
      within(inspector()).getByText(/Sus fases no se pueden editar en esta versión/),
    ).toBeTruthy();
    expect(inspector().textContent).not.toMatch(/junction|edge/i);
  });
  it('a read-only role sees the state but no add or remove button', async () => {
    const user = userEvent.setup();
    await open({ role: 'simtj-player' });
    await user.click(await screen.findByRole('option', { name: 'Intersection: a' }));
    expect(screen.queryByRole('button', { name: 'Add traffic signal' })).toBeNull();
    expect(within(inspector()).getByText('This intersection has no traffic signal.')).toBeTruthy();
  });
});

describe('Feature: 2d-editor inspector controls for signals (Requirement 31.9)', () => {
  const ctx = smallContext();
  const all = deriveControlAvailability(() => true);
  const none = deriveControlAvailability(() => false);
  it('an unsignalized intersection offers add, a signalized one remove and timing', () => {
    expect(inspectorControls({ kind: 'junction', id: 'a' }, ctx, all)).toMatchObject({
      signalToggle: 'add',
      signalToggleEnabled: true,
      signal: false,
      note: 'unsignalized',
    });
    expect(inspectorControls({ kind: 'junction', id: 'b' }, ctx, all)).toMatchObject({
      signalToggle: 'remove',
      signalToggleEnabled: true,
      signal: true,
      note: null,
    });
  });
  it('the effective set decides: added has no timing, removed offers a restore', () => {
    expect(
      inspectorControls({ kind: 'junction', id: 'a' }, ctx, all, false, new Set(['a', 'b'])),
    ).toMatchObject({ signalToggle: 'remove', signal: false, note: 'signalAdded' });
    expect(
      inspectorControls({ kind: 'junction', id: 'b' }, ctx, all, false, new Set()),
    ).toMatchObject({ signalToggle: 'restore', signal: false, note: 'signalRemoved' });
  });
  it('no permission, no toggle; Area_Mode and outside the study area, nothing', () => {
    expect(inspectorControls({ kind: 'junction', id: 'a' }, ctx, none).signalToggleEnabled).toBe(
      false,
    );
    expect(
      inspectorControls({ kind: 'junction', id: 'a' }, ctx, all, true).signalToggle,
    ).toBeNull();
  });
  it('the removal note keys: joined and unknown, nothing for a plain signal', () => {
    expect(removalNoteKey('joined')).toBe('editor.signal.joinedNote');
    expect(removalNoteKey('joined', true)).toBe('editor.signal.joinedBlockedNote');
    expect(removalNoteKey('unknown')).toBe('editor.signal.joinedUnknownNote');
    expect(removalNoteKey('ok')).toBeNull();
  });
});
