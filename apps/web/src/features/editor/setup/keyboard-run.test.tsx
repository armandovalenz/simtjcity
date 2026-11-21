// Keyboard-only scripted run (scenario-setup-ux task 9.1, R11.1). One user, no pointer: Tab, Enter,
// arrow keys and typing only, from an opened blank study area to a built traffic setup. Every key
// press is counted. It asserts reachability (each target is reached by Tab or it fails) and RECORDS
// the key count; it asserts no count. The answers of the server calls are scripted values. The
// last step, creating the scenario, is blocked in this build (CreateScenarioResponse is not
// registered), so the run ends at "Traffic ready" and checks that the blocked button says why.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AREA_ID, CORRELATION, PROJECT_ID } from '../testing/fixtures';
import { captureAnnouncements, okResult, renderEditor } from '../testing/render';

let restore: () => void = () => undefined;
beforeEach(() => {
  restore = captureAnnouncements().restore;
});
afterEach(() => {
  cleanup();
  restore();
});

const POINTER = {
  schemaVersion: '1.0.0',
  projectId: PROJECT_ID,
  areaId: AREA_ID,
  zoneSetRevisionId: 'zones-0001',
  parentZoneSetRevisionId: null,
  networkRevisionId: 'net-unit-0001',
  manifestS3Key: 'k',
  manifestChecksum: `sha256:${'a'.repeat(64)}`,
  status: 'READY',
  createdBy: '11111111-1111-4111-8111-111111111111',
  createdAt: '2026-10-30T20:00:00Z',
};
const BUILD = {
  schemaVersion: '1.0.0',
  demandBuildId: 'dbuild-0001',
  projectId: PROJECT_ID,
  zoneSetRevisionId: 'zones-0001',
  networkRevisionId: 'net-unit-0001',
  inputsS3Key: 'k',
  status: 'READY',
  demandRevisionId: 'demand-0001',
  synthetic: true,
  dataLabel: 'SYNTHETIC DEMAND',
  createdBy: '11111111-1111-4111-8111-111111111111',
  correlationId: CORRELATION,
  createdAt: '2026-10-30T20:00:00Z',
};

describe('keyboard-only run (recorded, reachability asserted)', () => {
  it('blank opened study area to built traffic, with Tab, Enter, arrows and typing only', async ({
    annotate,
  }) => {
    renderEditor({
      role: 'simtj-admin',
      query: `areaId=${AREA_ID}`,
      scene: {
        override: {
          'zoneSets.create': () => okResult(POINTER, 201),
          'demandBuilds.create': () => okResult(BUILD, 202),
          'demandRevisions.get': () =>
            okResult({
              demandRevisionId: 'demand-0001',
              networkRevisionId: 'net-unit-0001',
              zoneSetRevisionId: 'zones-0001',
              synthetic: true,
              dataLabel: 'SYNTHETIC DEMAND',
              createdAt: '2026-10-30T20:01:00Z',
            }),
        },
      },
    });
    const user = userEvent.setup();
    let keys = 0;
    const press = async (key: string): Promise<void> => {
      keys += 1;
      await user.keyboard(key);
    };
    /** Tab until `match` is focused. Fails (never skips) when it cannot be reached. */
    const tabTo = async (match: (el: Element) => boolean, what: string): Promise<void> => {
      for (let i = 0; i < 400; i += 1) {
        const active = document.activeElement;
        if (active !== null && active !== document.body && match(active)) return;
        await press('{Tab}');
      }
      throw new Error(`not reachable by keyboard: ${what}`);
    };
    const button = (name: RegExp | string) => (el: Element) => {
      const label = el.getAttribute('aria-label') ?? el.textContent;
      return (
        el.tagName === 'BUTTON' &&
        (typeof name === 'string' ? label.trim() === name : name.test(label))
      );
    };

    // Step 2: add two places (the second is outside the study area).
    await screen.findByRole('button', { name: 'Add your first place' });
    await tabTo(button('Add your first place'), 'Add your first place');
    await press('{Enter}');
    await screen.findByRole('heading', { name: 'Place 1' });
    await tabTo(button('Add a place at the center, then edit its corners'), 'Add a place');
    await press('{Enter}');
    await screen.findByRole('heading', { name: 'Place 2' });

    // Choose a road without the map: the road list, behind the Details disclosure.
    await tabTo((el) => el.tagName === 'SUMMARY' && /Details/.test(el.textContent), 'Details');
    await press('{Enter}');
    await tabTo(
      (el) => el.tagName === 'INPUT' && el.getAttribute('type') === 'search',
      'road search',
    );
    for (const c of 'Calle') await press(c);
    await tabTo((el) => el.getAttribute('role') === 'listbox', 'road list');
    await press('{Enter}');

    // Link it to Place 2, then save the places.
    await tabTo(button('Use the selected road for Place 2'), 'link road');
    await waitFor(() => {
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Use the selected road for Place 2' })
          .disabled,
      ).toBe(false);
    });
    await press('{Enter}');
    await tabTo(button('Save places'), 'Save places');
    await press('{Enter}');

    // "Continue" is offered once the step is done; it moves focus to the next step's heading.
    await tabTo(button('Continue to Entrances and exits'), 'Continue to step 3');
    await press('{Enter}');
    await screen.findByRole('region', { name: 'Place 2' });
    expect(document.activeElement?.id).toBe('ed-setup-step-entrances');
    await tabTo(
      (el) => el.tagName === 'INPUT' && el.getAttribute('type') === 'radio',
      'entrance choice',
    );
    // arrows inside the radio group; "Both" is the third choice
    const radios = within(
      screen.getByRole('region', { name: 'Place 2' }),
    ).getAllByRole<HTMLInputElement>('radio');
    const both = radios[2];
    for (let i = 0; i < 4 && both?.checked !== true; i += 1) await press('{ArrowDown}');
    expect(both?.checked).toBe(true);

    // Step 4: starter values.
    await tabTo(button('Continue to Trips'), 'Continue to step 4');
    await press('{Enter}');
    await tabTo(button('Start from typical weekday morning'), 'starter values');
    await press('{Enter}');

    // Step 5: build.
    await tabTo(button('Continue to Build traffic'), 'Continue to step 5');
    await press('{Enter}');
    await tabTo(button('Build traffic'), 'Build traffic');
    await press('{Enter}');
    expect((await screen.findAllByText('Traffic ready')).length).toBeGreaterThan(0);

    // Step 6: reachable and typed into; creating is blocked in this build and says why.
    await tabTo(button('Continue to Create scenario'), 'Continue to step 6');
    await press('{Enter}');
    await tabTo(
      (el) => el.id !== '' && el.tagName === 'INPUT' && el.getAttribute('type') === 'text',
      'scenario name',
    );
    for (const c of 'Centro') await press(c);
    const create = await screen.findByRole<HTMLButtonElement>('button', {
      name: 'Create scenario',
    });
    expect(create.disabled).toBe(true);
    // The reason beside the button, and the To do item, both say creating is not available.
    expect(screen.getByText(/answer format for it is not defined/)).toBeTruthy();
    expect(
      screen.getByText('Creating a scenario from here is not available in this build yet.'),
    ).toBeTruthy();
    expect(screen.queryByText('Name your scenario and create it.')).toBeNull();

    await annotate(
      `MEASURED keyboard-only (Tab, Enter, arrows, typing; no pointer): ${String(keys)} key presses from an ` +
        'opened blank study area (READY, no places) to "Traffic ready" in Step 5, plus typing a 6-letter name ' +
        'in Step 6. The path to a created scenario is not claimed: "Create scenario" is disabled in this build ' +
        '(CreateScenarioResponse is not registered). jsdom, scripted server answers, small test network.',
    );
    expect(keys).toBeGreaterThan(0);
  }, 60_000);
});
