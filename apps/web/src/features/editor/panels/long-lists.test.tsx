// The "more than three" paths of the side column lists (scenario-setup-ux, modal lists): bus route
// stops, signal phases, lanes and issues. Each has a summary (three shown, an opener) above three
// items and stays inline at exactly three. Behind a scripted Api_Client and fetch (labeled fakes);
// jsdom with the dialog polyfill of `renderEditor`. The networks here are test-local: one signal
// has four phases, one bus route has five stops and one road segment has five lanes.
import type { PatchSet } from '@simtj/contracts';
import { indexOf } from '@simtj/scenario-engine/testing';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDialogBridge } from '../shared-ui/dialog-bridge';
import { emptyPatchSet, smallRoads } from '../testing/fixtures';
import { smallGeometry } from '../testing/geometry';
import { captureAnnouncements, renderEditor, type EditorRender } from '../testing/render';
type RoadsFeatureCollection = ReturnType<typeof smallRoads>;
type Feature = RoadsFeatureCollection['features'][number];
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
const signalJunction = (id: string, position: Feature, durations: readonly number[]): Feature =>
  ({
    ...position,
    id,
    properties: {
      kind: 'junction',
      signalized: true,
      signalPhases: durations.map((d, i) => ({
        phaseId: `phase-${String(i)}`,
        durationSeconds: d,
      })),
    },
  }) as Feature;
const stopFeature = (id: string, edgeId: string, lon: number): Feature => ({
  type: 'Feature',
  id,
  geometry: { type: 'Point', coordinates: [lon, 32.5] },
  properties: { kind: 'stop', edgeId },
});
/** b has 4 phases, c has exactly 3, a and d have 2; route 1 has 5 stops, route 3 has exactly 3. */
function longRoads(): RoadsFeatureCollection {
  const base = smallRoads();
  const at = (id: string): Feature => {
    const f = base.features.find((x) => x.id === id);
    if (f === undefined) throw new Error(`no ${id}`);
    return f;
  };
  const replaced: Record<string, Feature> = {
    a: signalJunction('a', at('a'), [20, 20]),
    b: signalJunction('b', at('b'), [5, 5, 5, 5]),
    c: signalJunction('c', at('c'), [10, 10, 10]),
    d: signalJunction('d', at('d'), [20, 20]),
  };
  return {
    ...base,
    transitRoutes: [
      {
        routeId: 'osm-route-1',
        stopIds: ['stop-a', 'stop-b', 'stop-c', 'stop-d', 'stop-e'],
        headwayMinutes: 10,
      },
      { routeId: 'osm-route-3', stopIds: ['stop-a', 'stop-b', 'stop-c'], headwayMinutes: 12 },
    ],
    features: [
      ...base.features.map((f) => replaced[f.id] ?? f),
      stopFeature('stop-c', 'E', -116.9985),
      stopFeature('stop-d', 'L', -116.9975),
      stopFeature('stop-e', 'L', -116.9972),
    ],
  };
}
/** The small geometry with two more lanes on E: E has 4, its twin -E has 1. */
function fiveLaneGeometry(): ReturnType<typeof smallGeometry> {
  const g = smallGeometry();
  const first = g.lanes[0];
  if (first === undefined) throw new Error('no lane');
  const extra = [2, 3].map((index) => ({ ...first, laneId: `E_${String(index)}`, index }));
  return {
    ...g,
    counts: { ...g.counts, lanes: g.counts.lanes + extra.length },
    lanes: [...g.lanes, ...extra],
  };
}
function fourIssues(): PatchSet {
  const op = (junctionId: string, i: number): PatchSet['operations'][number] => ({
    opId: `op-${String(i)}`,
    type: 'SET_SIGNAL_PHASE',
    junctionId,
    phaseId: 'phase-0',
    durationSeconds: 1,
  });
  return { ...emptyPatchSet(), operations: ['a', 'b', 'c', 'd'].map(op) };
}
async function open(patchSet: PatchSet = emptyPatchSet()): Promise<EditorRender> {
  const roads = longRoads();
  const view = renderEditor(
    {
      scene: {
        patchSet,
        fetchBodies: {
          roads,
          networkIdIndex: indexOf(roads),
          networkGeometry: fiveLaneGeometry(),
        },
      },
    },
    capture.spoken,
  );
  await screen.findByRole('listbox', { name: /road segments and intersections you can edit/i });
  return view;
}
const pick = async (user: ReturnType<typeof userEvent.setup>, name: RegExp): Promise<void> => {
  await user.click(await screen.findByRole('option', { name }));
};
const inspector = (): HTMLElement => {
  const el = document.querySelector<HTMLElement>('section[aria-labelledby="ed-inspector-h"]');
  if (el === null) throw new Error('no inspector');
  return el;
};
const itemTexts = (list: HTMLElement): string[] =>
  within(list)
    .getAllByRole('listitem')
    .map((li) => li.textContent.slice(0, 6));
describe('bus route stops', () => {
  it('shows three stops and an opener above three; the dialog lists all and reorders through the route edit', async () => {
    const user = userEvent.setup();
    const view = await open();
    await user.selectOptions(screen.getByLabelText('Bus route'), 'osm-route-1');
    expect(screen.getByTestId('stops-summary').textContent).toBe('5 stops, in order.');
    const inline = screen.getByRole('list', { name: 'Stops in travel order' });
    expect(itemTexts(inline)).toEqual(['stop-a', 'stop-b', 'stop-c']);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    const opener = screen.getByRole('button', { name: 'Edit stops' });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Stops of osm-route-1' });
    const list = within(dialog).getByRole('list', { name: 'Stops in travel order' });
    expect(itemTexts(list)).toEqual(['stop-a', 'stop-b', 'stop-c', 'stop-d', 'stop-e']);
    // The same buttons as the inline list: each one is a route edit, one undo step.
    await user.click(within(dialog).getByRole('button', { name: 'Move down stop stop-a' }));
    expect(itemTexts(within(dialog).getByRole('list', { name: 'Stops in travel order' }))).toEqual([
      'stop-b',
      'stop-a',
      'stop-c',
      'stop-d',
      'stop-e',
    ]);
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Move up stop stop-e' }));
    expect(itemTexts(within(dialog).getByRole('list', { name: 'Stops in travel order' }))).toEqual([
      'stop-b',
      'stop-a',
      'stop-c',
      'stop-e',
      'stop-d',
    ]);
    expect(
      within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Move up stop stop-b' })
        .disabled,
    ).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: 'Remove stop stop-d' }));
    expect(within(dialog).queryByRole('button', { name: 'Remove stop stop-d' })).toBeNull();
    // Done closes it and focus returns to the opener.
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(opener);
    expect(screen.getByTestId('stops-summary').textContent).toBe('4 stops, in order.');
    expect(view.api.calls.some((c) => c.id === 'versions.create')).toBe(false);
  });
  it('Escape closes the dialog and returns focus to the opener', async () => {
    const user = userEvent.setup();
    await open();
    await user.selectOptions(screen.getByLabelText('Bus route'), 'osm-route-1');
    const opener = screen.getByRole('button', { name: 'Edit stops' });
    await user.click(opener);
    await screen.findByRole('dialog', { name: 'Stops of osm-route-1' });
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(opener);
  });
  it('a stop link in the dialog closes it and the Back chip reopens it on the same stop', async () => {
    const user = userEvent.setup();
    await open();
    await user.selectOptions(screen.getByLabelText('Bus route'), 'osm-route-1');
    await user.click(screen.getByRole('button', { name: 'Edit stops' }));
    const dialog = await screen.findByRole('dialog', { name: 'Stops of osm-route-1' });
    await user.click(within(dialog).getByRole('button', { name: 'Show stop-d on the map' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await user.click(screen.getByRole('button', { name: 'Back to Bus routes' }));
    await screen.findByRole('dialog', { name: 'Stops of osm-route-1' });
  });
  it('stays inline at exactly three stops: the list has the move and remove buttons, no opener', async () => {
    const user = userEvent.setup();
    await open();
    await user.selectOptions(screen.getByLabelText('Bus route'), 'osm-route-3');
    expect(screen.queryByTestId('stops-summary')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit stops' })).toBeNull();
    const list = screen.getByRole('list', { name: 'Stops in travel order' });
    expect(itemTexts(list)).toEqual(['stop-a', 'stop-b', 'stop-c']);
    await user.click(screen.getByRole('button', { name: 'Move down stop stop-a' }));
    expect(itemTexts(screen.getByRole('list', { name: 'Stops in travel order' }))).toEqual([
      'stop-b',
      'stop-a',
      'stop-c',
    ]);
  });
});
describe('signal phases', () => {
  const openPhases = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
    await pick(user, /^Intersection: b/);
    expect(screen.getByTestId('phases-summary').textContent).toBe('4 signal phases.');
    expect(screen.queryAllByRole('slider')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Edit signal phases' }));
    return screen.findByRole('dialog', { name: 'Signal phases' });
  };
  it('the dialog has a slider per phase and the cycle total; an edit dispatches the phase event; the cycle message shows only when the cycle gets worse than an out-of-range base', async () => {
    const user = userEvent.setup();
    await open();
    const dialog = await openPhases(user);
    const sliders = within(dialog).getAllByRole('slider');
    expect(sliders).toHaveLength(4);
    expect(within(dialog).getByText('Cycle total: 20 s (baseline 20 s)')).toBeTruthy();
    // The cycle starts below the minimum (4 x 5 s) as in the network revision itself, so it is
    // not blocked: no range alert until an edit makes it worse (ED-3, A-30).
    expect(within(dialog).queryByRole('alert')).toBeNull();
    const first = sliders[0] as HTMLInputElement;
    fireEvent.change(first, { target: { value: '10' } });
    expect(within(dialog).getByText('Cycle total: 25 s (baseline 20 s)')).toBeTruthy();
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    fireEvent.keyUp(first);
    expect(await screen.findByText('Unsaved changes')).toBeTruthy();
    // Shortening a phase below the network's own cycle is out of range and worse: the alert shows.
    fireEvent.change(first, { target: { value: '1' } });
    expect(within(dialog).getByText('Cycle total: 16 s (baseline 20 s)')).toBeTruthy();
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'The cycle must stay between 30 and 300 seconds.',
    );
    fireEvent.change(first, { target: { value: '10' } });
    // A second phase brings the cycle into range.
    fireEvent.change(within(dialog).getAllByRole('slider')[1] as HTMLInputElement, {
      target: { value: '15' },
    });
    fireEvent.keyUp(within(dialog).getAllByRole('slider')[1] as HTMLInputElement);
    await waitFor(() => {
      expect(within(dialog).getByText('Cycle total: 35 s (baseline 20 s)')).toBeTruthy();
    });
    expect(within(dialog).queryByRole('alert')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit signal phases' }));
  });
  it('stays inline at exactly three phases: three sliders, no opener', async () => {
    const user = userEvent.setup();
    await open();
    await pick(user, /^Intersection: c/);
    expect(screen.queryByTestId('phases-summary')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit signal phases' })).toBeNull();
    expect(screen.getAllByRole('slider')).toHaveLength(3);
  });
});
describe('lanes', () => {
  it('shows a count and opener above three lanes; the read-only dialog lists every lane', async () => {
    const user = userEvent.setup();
    await open();
    await pick(user, /^Road segment: Avenida Revolución/);
    const panel = within(inspector());
    expect(panel.getByTestId('lanes-summary').textContent).toBe('5 lanes.');
    expect(panel.queryByRole('list', { name: 'Road segment E' })).toBeNull();
    const opener = panel.getByRole('button', { name: 'View all lanes' });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Lanes of this road segment' });
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(5);
    expect(within(dialog).getByRole('list', { name: 'Road segment E' })).toBeTruthy();
    expect(within(dialog).getByRole('list', { name: 'Road segment -E' })).toBeTruthy();
    // Read only: no field or edit button, just Done.
    expect(within(dialog).queryAllByRole('textbox')).toHaveLength(0);
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Done']);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(opener);
  });
  it('stays inline at exactly three lanes', async () => {
    const user = userEvent.setup();
    // Road segment L has one lane in this geometry; E and -E would be five. Use a three-lane edge:
    // the default small geometry has E with two lanes plus -E with one.
    const roads = longRoads();
    renderEditor(
      {
        scene: {
          fetchBodies: {
            roads,
            networkIdIndex: indexOf(roads),
            networkGeometry: smallGeometry(),
          },
        },
      },
      capture.spoken,
    );
    await screen.findByRole('listbox', { name: /road segments and intersections you can edit/i });
    await pick(user, /^Road segment: Avenida Revolución/);
    const panel = within(inspector());
    expect(panel.queryByTestId('lanes-summary')).toBeNull();
    expect(panel.queryByRole('button', { name: 'View all lanes' })).toBeNull();
    expect(panel.getByRole('list', { name: 'Road segment E' })).toBeTruthy();
  });
});
describe('issues', () => {
  it('shows three and "View all issues"; every affected intersection in the dialog is a map link that leaves a Back chip', async () => {
    const user = userEvent.setup();
    await open(fourIssues());
    const section = (): HTMLElement => {
      const el = document.querySelector<HTMLElement>('section[aria-labelledby="ed-issues-h"]');
      if (el === null) throw new Error('no issues');
      return el;
    };
    await waitFor(() => {
      expect(within(section()).getAllByRole('listitem')).toHaveLength(3);
    });
    const opener = within(section()).getByRole('button', { name: 'View all issues (4)' });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'All checks' });
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(4);
    for (const id of ['a', 'b', 'c', 'd']) {
      expect(within(dialog).getByRole('button', { name: `Show ${id} on the map` })).toBeTruthy();
    }
    await user.click(within(dialog).getByRole('button', { name: 'Show c on the map' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    const chip = screen.getByRole('button', { name: 'Back to All checks' });
    expect(document.activeElement).toBe(chip);
    await user.click(chip);
    const again = await screen.findByRole('dialog', { name: 'All checks' });
    const row = document.activeElement?.closest('li');
    expect(within(again).getAllByRole('listitem')).toContain(row);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Show a on the map');
  });
  it('stays inline at exactly three issues', async () => {
    await open({ ...fourIssues(), operations: fourIssues().operations.slice(0, 3) });
    await waitFor(() => {
      expect(
        document.querySelector('section[aria-labelledby="ed-issues-h"]')?.querySelectorAll('li'),
      ).toHaveLength(3);
    });
    expect(screen.queryByRole('button', { name: /^View all issues/ })).toBeNull();
  });
});
describe('tooltips inside an editor dialog', () => {
  it('an icon-only control in the open <dialog> shows its tooltip inside that dialog', async () => {
    const user = userEvent.setup();
    await open();
    await user.selectOptions(screen.getByLabelText('Bus route'), 'osm-route-1');
    await user.click(screen.getByRole('button', { name: 'Edit stops' }));
    const dialog = await screen.findByRole('dialog', { name: 'Stops of osm-route-1' });
    const remove = within(dialog).getByRole('button', { name: 'Remove stop stop-a' });
    await user.hover(remove);
    const tip = await within(dialog).findByRole('tooltip');
    expect(tip.textContent).toBe('Remove stop stop-a');
    expect(dialog.contains(tip)).toBe(true);
    expect(remove.getAttribute('aria-describedby')).toBe(tip.id);
  });
});
