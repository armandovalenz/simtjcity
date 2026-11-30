// Tasks 11.9 and 12.4: component tests for the editing panels, save, conflict and the guard.
// A scripted Api_Client and a scripted `fetch` stand in for the server (labeled fakes); the map
// itself is covered by the browser suite because jsdom has no WebGL.
import { must } from './testing/fixtures';
import { ROLES, authorize, type Role } from '@simtj/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyPatchSet } from './testing/fixtures';
import { SHOW_PLANNING_PROPOSAL_PANEL } from './proposals/panel-visibility';
import {
  captureAnnouncements,
  errorResult,
  okResult,
  renderEditor,
  type EditorRender,
  type RenderOptions,
} from './testing/render';

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});

async function open(o: RenderOptions = {}): Promise<EditorRender> {
  const view = renderEditor(o, capture.spoken);
  await screen.findByRole('listbox', {
    name: /road segments and intersections you can edit|tramos de calle/i,
  });
  return view;
}

async function selectJunctionB(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(await screen.findByRole('option', { name: 'Intersection: b' }));
}

async function editPhase(user: ReturnType<typeof userEvent.setup>, value: string): Promise<void> {
  const input = await screen.findByLabelText('Phase phase-0 duration (seconds)');
  await user.clear(input);
  await user.type(input, `${value}{Enter}`);
}

describe('Feature: 2d-editor AI suggestions panel is hidden (2026-11-30 decision)', () => {
  it('EditorView does not render the Proposal_Review_Panel by default, for a role that may ask', async () => {
    await open({ role: 'simtj-admin' });
    expect(SHOW_PLANNING_PROPOSAL_PANEL).toBe(false);
    expect(screen.queryByRole('region', { name: 'AI suggestions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ask for AI suggestions' })).toBeNull();
  });
});
describe('Feature: 2d-editor load (Requirements 1.1 to 1.5, 1.8, 13.3)', () => {
  it('loads the scenario head, the area and four artifacts through the Api_Client and one fetch each', async () => {
    const view = await open();
    // The zone reads (19.1) follow the network load and never hold up the overlay.
    await screen.findByText('Places zones-test0001');
    await waitFor(() => {
      expect(view.api.calls.some((c) => c.id === 'runs.list')).toBe(true);
    });
    const network = [
      'areas.get',
      'network.artifact',
      'network.artifact',
      'network.artifact',
      'network.featureIndex',
      'scenarios.get',
      'versions.artifact',
      'versions.get',
    ];
    const zones = [
      'demandRevisions.artifact',
      'demandRevisions.get',
      'zoneSets.artifact',
      'zoneSets.get',
      'zoneSets.list',
    ];
    expect(view.api.calls.map((c) => c.id).sort()).toEqual(
      // The top bar's latest-run chip also reads the scenario's runs.
      [...network, ...zones, 'runs.list'].sort(),
    );
    // The network artifacts come first; the overlay does not wait for the zone reads.
    const firstZoneRead = view.api.calls.findIndex((c) => zones.includes(c.id));
    expect(
      view.api.calls
        .slice(0, firstZoneRead)
        .map((c) => c.id)
        .sort(),
    ).toEqual(network);
    // The only fetches are presigned artifacts: no credentials, no custom headers.
    expect(view.fetched.urls).toHaveLength(7);
    for (const init of view.fetched.init) {
      expect(init).toEqual({ credentials: 'omit', method: 'GET' });
    }
    expect(JSON.stringify(view.logger.entries)).not.toContain('s3.example.invalid');
  });

  it('shows the revision mismatch text with the correlationId and no editing control (1.3)', async () => {
    renderEditor({ scene: { patchSet: emptyPatchSet('net-other-0002') } });
    expect(await screen.findByText("This map does not match the scenario's network.")).toBeTruthy();
    expect(screen.getByText(/Reference:/)).toBeTruthy();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Apply changes' })).toBeNull();
  });

  it('shows the error copy with Try again when an artifact request fails (1.8)', async () => {
    renderEditor({
      scene: {
        override: {
          'network.featureIndex': () =>
            errorResult('SERVICE_UNAVAILABLE', { status: 503, retryable: true }),
        },
      },
    });
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.queryByText('server text that must never be shown')).toBeNull();
  });

  it('shows "The network data is invalid." when an artifact fails parsing (13.3)', async () => {
    renderEditor({ scene: { fetchBodies: { roads: { not: 'roads' } } } });
    expect(await screen.findByText('The network data is invalid.')).toBeTruthy();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('renders in es-MX too', async () => {
    renderEditor({ locale: 'es-MX' });
    expect(await screen.findByRole('heading', { name: 'Editor de planeación (2D)' })).toBeTruthy();
    expect(await screen.findByRole('option', { name: 'Intersección: b' })).toBeTruthy();
  });
});

describe('Feature: 2d-editor feature list and Inspector (Requirements 8.4 to 8.7)', () => {
  it('lists only in-study-area canonical road segments and the intersections around them', async () => {
    await open();
    const options = within(screen.getByRole('listbox'))
      .getAllByRole('option')
      .map((o) => o.childNodes[0]?.textContent);
    expect(options).toContain('Road segment: Avenida Revolución');
    expect(options).toContain('Road segment: Calle Segunda');
    // -E is the twin side; F lies outside the study area box.
    expect(options).not.toContain('Road segment: -E');
    expect(options).not.toContain('Road segment: F');
    expect(options).not.toContain('Intersection: d');
  });

  it('filters case-insensitively', async () => {
    const user = userEvent.setup();
    await open();
    await user.type(screen.getByLabelText('Search by street name or ID'), 'SEGUNDA');
    expect(
      within(screen.getByRole('listbox'))
        .getAllByRole('option')
        .map((o) => o.childNodes[0]?.textContent),
    ).toEqual(['Road segment: Calle Segunda']);
  });

  it('arrow keys move, Enter selects and the Inspector names the road segment', async () => {
    const user = userEvent.setup();
    await open();
    screen.getByRole('listbox').focus();
    await user.keyboard('{ArrowDown}{Enter}');
    const inspector = must(
      screen.getByRole('heading', { name: 'Selected feature' }).closest('section'),
    );
    expect(within(inspector).getByText('Road segment')).toBeTruthy();
    expect(capture.spoken.some((s) => s.startsWith('Road segment'))).toBe(true);
  });

  it('Escape clears the selection and focuses the feature list', async () => {
    const user = userEvent.setup();
    await open();
    await selectJunctionB(user);
    expect(screen.getByText('Traffic signal, cycle 40 seconds')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.getByText(/Select a road segment or an intersection/)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('listbox'));
  });

  it('shows "This intersection has no traffic signal." for an unsignalized intersection (3.6)', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('option', { name: 'Intersection: a' }));
    expect(screen.getByText('This intersection has no traffic signal.')).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Signal phases' })).toBeNull();
  });
});

describe('Feature: 2d-editor direction controls (Requirements 2.1 to 2.3)', () => {
  it('offers Current and both one-way directions for a two-way baseline, and says what changes (2.3)', async () => {
    const user = userEvent.setup();
    await open();
    // E has a twin, so its base is two-way.
    await user.click(screen.getByRole('option', { name: /^Road segment: Avenida Revolución/ }));
    expect(screen.getByRole('radiogroup', { name: 'Direction of travel' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Current' }).matches(':checked')).toBe(true);
    expect(screen.getByText('No change from the baseline (Two-way).')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'One-way (forward)' }));
    expect(screen.getByRole('radio', { name: 'One-way (forward)' }).matches(':checked')).toBe(true);
    expect(screen.getByText('Baseline: Two-way. Planned: One-way (forward).')).toBeTruthy();
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    // The planned change is described without any traffic value.
    expect(screen.getByText('Planned changes, not simulated')).toBeTruthy();
    // "Current" restores the baseline direction.
    await user.click(screen.getByRole('radio', { name: 'Current' }));
    expect(screen.getByText('No change from the baseline (Two-way).')).toBeTruthy();
  });
});
describe('Feature: 2d-editor signal controls (Requirements 3.1, 3.3)', () => {
  it('shows base and planned durations and the total cycle', async () => {
    const user = userEvent.setup();
    await open();
    await selectJunctionB(user);
    expect(screen.getByRole('table', { name: 'Signal phases' })).toBeTruthy();
    expect(screen.getByText('Cycle total: 40 s (baseline 40 s)')).toBeTruthy();
    await editPhase(user, '25');
    expect(screen.getByText('Cycle total: 45 s (baseline 40 s)')).toBeTruthy();
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
  });

  it.each(['0', '301', '1.5', 'abc', ''])(
    'rejects "%s" with the message and records nothing',
    async (value) => {
      const user = userEvent.setup();
      await open();
      await selectJunctionB(user);
      const input = await screen.findByLabelText('Phase phase-0 duration (seconds)');
      await user.clear(input);
      if (value !== '') await user.type(input, value);
      await user.keyboard('{Enter}');
      expect(
        await screen.findByText('Phase duration must be a whole number from 1 to 300 seconds.'),
      ).toBeTruthy();
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(screen.queryByText('Unsaved changes')).toBeNull();
    },
  );
});

describe('Feature: 2d-editor transit routes (Requirements 4.1 to 4.7)', () => {
  it('creates a route with 2 existing stops, orders them and removes the route', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'New bus route' }));
    expect(
      screen.getByText(/New route\. It is added to the changes once it has 2 stops\./),
    ).toBeTruthy();
    const stopSelect = screen.getByLabelText('Existing bus stop');
    await user.selectOptions(stopSelect, 'stop-a');
    await user.click(screen.getByRole('button', { name: 'Add stop' }));
    // One stop: still a local draft, no unsaved change yet.
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add stop' }));
    expect(screen.getByText('This stop is already on the route.')).toBeTruthy();
    await user.selectOptions(stopSelect, 'stop-b');
    await user.click(screen.getByRole('button', { name: 'Add stop' }));
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    const stops = screen.getByRole('list', { name: 'Stops in travel order' });
    expect(
      within(stops)
        .getAllByRole('listitem')
        .map((li) => li.textContent.slice(0, 6)),
    ).toEqual(['stop-a', 'stop-b']);
    await user.click(screen.getByRole('button', { name: 'Move down stop stop-a' }));
    expect(
      within(stops)
        .getAllByRole('listitem')
        .map((li) => li.textContent.slice(0, 6)),
    ).toEqual(['stop-b', 'stop-a']);
    await user.click(screen.getByRole('button', { name: 'Remove route' }));
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('accepts a headway of 1 to 120 and rejects anything else', async () => {
    const user = userEvent.setup();
    await open();
    await user.selectOptions(screen.getByLabelText('Bus route'), 'osm-route-1');
    const headway = screen.getByLabelText('Headway (minutes)');
    await user.clear(headway);
    await user.type(headway, '121{Enter}');
    expect(screen.getByText('Headway must be a whole number from 1 to 120 minutes.')).toBeTruthy();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    await user.clear(headway);
    await user.type(headway, '12{Enter}');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
  });

  it('offers only existing stops and no stop creation control (4.10)', async () => {
    const user = userEvent.setup();
    await open();
    await user.selectOptions(screen.getByLabelText('Bus route'), 'osm-route-1');
    const options = within(screen.getByLabelText('Existing bus stop'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual(['Choose a stop', 'stop-a', 'stop-b']);
    expect(screen.queryByRole('button', { name: /create stop|new stop/i })).toBeNull();
  });
});

describe('Feature: 2d-editor issues and Run_Gate (Requirements 6.1 to 6.6, 12.1 to 12.4)', () => {
  it('lists an issue with severity word and message, and "Show on map" highlights it', async () => {
    const user = userEvent.setup();
    const view = await open();
    await selectJunctionB(user);
    const first = await screen.findByLabelText('Phase phase-0 duration (seconds)');
    await user.clear(first);
    await user.type(first, '1{Enter}');
    const second = screen.getByLabelText('Phase phase-1 duration (seconds)');
    await user.clear(second);
    await user.type(second, '1{Enter}');
    expect(await screen.findByText('Error')).toBeTruthy();
    expect(
      screen.getByText('The signal cycle at b must be between 30 and 300 seconds.'),
    ).toBeTruthy();
    expect(screen.getByText('Fix 1 errors before saving.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Apply changes' }).matches(':disabled')).toBe(true);
    expect(screen.getByText('Save your changes first.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show b on the map' }));
    expect(view.bus.get('editor.runGate')).toMatchObject({ visible: true, enabled: false });
  });

  it('shows the synthetic demand label with the demand revision ID', async () => {
    await open();
    expect(screen.getByText('Synthetic demand demand-test0001')).toBeTruthy();
  });
});

describe('Feature: 2d-editor per-role controls (Requirements 15.2 to 15.11, 16.6)', () => {
  it.each(ROLES)(
    '%s sees exactly the controls the Permission_Matrix allows',
    async (role: Role) => {
      const canSave = authorize({
        role,
        permission: 'scenarioVersion.save',
        isProjectMember: true,
        isRunCreator: false,
      }).allowed;
      const canRun = authorize({
        role,
        permission: 'run.create',
        isProjectMember: true,
        isRunCreator: false,
      }).allowed;
      const user = userEvent.setup();
      const view = await open({ role });
      await user.click(screen.getByRole('option', { name: /^Road segment: Calle Segunda/ }));
      const has = (name: string): boolean => screen.queryByRole('button', { name }) !== null;
      // A denied control is not in the DOM at all (15.7).
      expect(screen.queryAllByRole('radio').length > 0).toBe(canSave);
      expect(has('Apply changes')).toBe(canSave);
      expect(has('Undo')).toBe(canSave);
      expect(has('Redo')).toBe(canSave);
      expect(has('New bus route')).toBe(canSave);
      expect(screen.queryByText("View only. Your role can't edit scenarios.") !== null).toBe(
        !canSave,
      );
      // Details stay visible for everyone (15.6).
      expect(screen.getByText('Road segment')).toBeTruthy();
      // The published Run_Gate follows run.create and the validation of the loaded version.
      await waitFor(() => {
        expect(view.bus.get('editor.runGate')).toMatchObject({ visible: canRun });
      });
      if (canRun)
        expect(view.bus.get('editor.runGate')).toMatchObject({
          enabled: true,
          scenarioVersionId: 'v000001',
        });
    },
  );

  it('read-only roles announce it once on open and their keyboard shortcuts do nothing', async () => {
    const user = userEvent.setup();
    await open({ role: 'simtj-player' });
    expect(
      capture.spoken.filter((s) => s === "View only. Your role can't edit scenarios."),
    ).toHaveLength(1);
    await user.keyboard('{Control>}z{/Control}');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('focus order is top bar (save controls), feature list, Inspector, issue list', async () => {
    await open();
    const order = [
      screen.getByRole('toolbar'),
      screen.getByRole('listbox'),
      screen.getByRole('heading', { name: 'Selected feature' }),
      screen.getByRole('heading', { name: 'Checks' }),
    ];
    for (let i = 1; i < order.length; i += 1) {
      expect(
        must(order[i - 1]).compareDocumentPosition(must(order[i])) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it('every input has a visible label with its unit', async () => {
    const user = userEvent.setup();
    await open();
    await selectJunctionB(user);
    expect(screen.getByLabelText('Phase phase-0 duration (seconds)')).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Bus route'), 'osm-route-1');
    expect(screen.getByLabelText('Headway (minutes)')).toBeTruthy();
  });
});

describe('Feature: 2d-editor save, conflict and guard (Requirements 5.5 to 5.9, 11.1 to 11.7)', () => {
  it('save 201 loads the new version, clears the history and announces it', async () => {
    const user = userEvent.setup();
    const view = await open();
    await selectJunctionB(user);
    await editPhase(user, '25');
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    await waitFor(() => {
      expect(capture.spoken).toContain('Saved as version v000002.');
    });
    const save = must(view.api.calls.find((c) => c.id === 'versions.create'));
    expect(save.body).toMatchObject({
      parentVersionId: 'v000001',
      expectedHeadVersionId: 'v000001',
      demandRevisionId: 'demand-test0001',
    });
    expect(save.idempotencyKey).toMatch(/\S/);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(screen.getByRole('button', { name: 'Undo' }).matches(':disabled')).toBe(true);
    expect(view.bus.get('editor.runGate')).toMatchObject({
      enabled: true,
      scenarioVersionId: 'v000002',
    });
  });

  it('a 409 shows the dialog; "Save as branch" re-reads the head and sends a new key', async () => {
    const user = userEvent.setup();
    let saves = 0;
    const view = await open({
      scene: {
        saveResponse: () => {
          saves += 1;
          return saves === 1
            ? errorResult('VERSION_CONFLICT')
            : okResult(
                {
                  schemaVersion: '1.0.0',
                  versionId: 'v000006',
                  scenarioId: 'scn-test0001',
                  projectId: 'prj-test0001',
                  parentVersionId: 'v000001',
                  networkRevisionId: 'net-unit-0001',
                  demandRevisionId: 'demand-test0001',
                  interventionsS3Key: 'k',
                  interventionsChecksum: `sha256:${'a'.repeat(64)}`,
                  operationCount: 1,
                  createdBy: { kind: 'USER', userId: '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b' },
                  createdAt: '2026-10-30T20:00:00Z',
                  status: 'READY',
                },
                201,
              );
        },
      },
    });
    await selectJunctionB(user);
    await editPhase(user, '25');
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Someone saved a newer version',
    });
    expect(within(dialog).getByRole('button', { name: 'Reload latest version' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Keep editing' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Save as branch' }));
    await waitFor(() => {
      expect(capture.spoken).toContain('Saved as version v000006.');
    });
    const creates = view.api.calls.filter((c) => c.id === 'versions.create');
    expect(creates).toHaveLength(2);
    expect(must(creates[1]).idempotencyKey).not.toBe(must(creates[0]).idempotencyKey);
    // The head was read again between the two saves.
    expect(view.api.calls.filter((c) => c.id === 'scenarios.get')).toHaveLength(2);
  });

  it('"Reload latest version" asks "Discard your unsaved changes?" first', async () => {
    const user = userEvent.setup();
    const view = await open({ scene: { saveResponse: () => errorResult('VERSION_CONFLICT') } });
    await selectJunctionB(user);
    await editPhase(user, '25');
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Someone saved a newer version',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Reload latest version' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Reload latest version' });
    expect(within(confirm).getByText('Discard your unsaved changes?')).toBeTruthy();
    const before = view.api.calls.filter((c) => c.id === 'scenarios.get').length;
    await user.click(within(confirm).getByRole('button', { name: 'Reload latest version' }));
    await waitFor(() => {
      expect(view.api.calls.filter((c) => c.id === 'scenarios.get').length).toBe(before + 1);
    });
    await waitFor(() => {
      expect(screen.queryByText('Unsaved changes')).toBeNull();
    });
  });

  it('"Keep editing" closes the dialog and keeps the draft', async () => {
    const user = userEvent.setup();
    await open({ scene: { saveResponse: () => errorResult('VERSION_CONFLICT') } });
    await selectJunctionB(user);
    await editPhase(user, '25');
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Someone saved a newer version',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => {
      expect(
        screen.queryByRole('alertdialog', { name: 'Someone saved a newer version' }),
      ).toBeNull();
    });
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
  });

  it('a 403 keeps the draft, shows the error with its reference and no server text', async () => {
    const user = userEvent.setup();
    await open({ scene: { saveResponse: () => errorResult('FORBIDDEN', { status: 403 }) } });
    await selectJunctionB(user);
    await editPhase(user, '25');
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    expect(await screen.findByText(/Reference:/)).toBeTruthy();
    expect(screen.queryByText('server text that must never be shown')).toBeNull();
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('a retryable 503 "Try again" re-sends the same Idempotency-Key', async () => {
    const user = userEvent.setup();
    const view = await open({
      scene: {
        saveResponse: (_call, n) =>
          n === 1
            ? errorResult('SERVICE_UNAVAILABLE', { status: 503, retryable: true })
            : errorResult('FORBIDDEN', { status: 403 }),
      },
    });
    await selectJunctionB(user);
    await editPhase(user, '25');
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(view.api.calls.filter((c) => c.id === 'versions.create')).toHaveLength(2);
    });
    const [first, second] = view.api.calls.filter((c) => c.id === 'versions.create');
    expect(must(second).idempotencyKey).toBe(must(first).idempotencyKey);
  });

  it('DEMAND_SWITCH_REQUIRED keeps the draft and shows an error with the correlationId', async () => {
    const user = userEvent.setup();
    await open({
      scene: {
        saveResponse: () =>
          errorResult('VALIDATION_ERROR', {
            status: 422,
            fieldErrors: [
              { path: '/demandRevisionId', code: 'DEMAND_SWITCH_REQUIRED', message: 'x' },
            ],
          }),
      },
    });
    await selectJunctionB(user);
    await editPhase(user, '25');
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    expect(await screen.findByText(/Reference:/)).toBeTruthy();
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
  });

  it('Ctrl+Z inside a text input does not undo; outside it does', async () => {
    const user = userEvent.setup();
    await open();
    await selectJunctionB(user);
    await editPhase(user, '25');
    const input = screen.getByLabelText('Phase phase-0 duration (seconds)');
    input.focus();
    await user.keyboard('{Control>}z{/Control}');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    screen.getByRole('listbox').focus();
    await user.keyboard('{Control>}z{/Control}');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
  });

  it('beforeunload is registered while changes exist and removed after undo', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const user = userEvent.setup();
    await open();
    const count = (spy: typeof add): number =>
      spy.mock.calls.filter(([type]) => type === 'beforeunload').length;
    expect(count(add)).toBe(0);
    await selectJunctionB(user);
    await editPhase(user, '25');
    expect(count(add)).toBe(1);
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(count(remove)).toBe(1);
    add.mockRestore();
    remove.mockRestore();
  });

  it('read-only roles never register beforeunload', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    await open({ role: 'simtj-player' });
    expect(add.mock.calls.filter(([type]) => type === 'beforeunload')).toHaveLength(0);
    add.mockRestore();
  });

  it('while a save is in flight the editing controls are disabled (5.9)', async () => {
    const user = userEvent.setup();
    let release: (() => void) | undefined;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const view = await open();
    // Replace the save answer with one that waits.
    const original = view.api.send.bind(view.api);
    (view.api as { send: typeof original }).send = (endpoint: { id: string }, args: unknown) =>
      endpoint.id === 'versions.create'
        ? hold.then(() => errorResult('FORBIDDEN', { status: 403 }))
        : original(endpoint as never, args as never);
    await selectJunctionB(user);
    await editPhase(user, '25');
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    expect(screen.getByRole('button', { name: 'Apply changes' }).matches(':disabled')).toBe(true);
    expect(screen.getByLabelText('Phase phase-0 duration (seconds)').matches(':disabled')).toBe(
      true,
    );
    expect(screen.getByRole('button', { name: 'Undo' }).matches(':disabled')).toBe(true);
    release?.();
    await screen.findByRole('alert');
  });
});

describe('Feature: 2d-editor router prerequisite (G-08)', () => {
  it('without a data router the in-app leave prompt is not rendered, only beforeunload protects', async () => {
    const user = userEvent.setup();
    await open();
    await selectJunctionB(user);
    await editPhase(user, '25');
    expect(screen.queryByRole('alertdialog', { name: 'Unsaved changes' })).toBeNull();
  });
});
describe('Feature: 2d-editor visual controls (R28 phase 2)', () => {
  it('a phase slider shows the live cycle total and commits one undo step on blur', async () => {
    const user = userEvent.setup();
    await open();
    await selectJunctionB(user);
    const slider = await screen.findByRole('slider', { name: /Phase phase-0 duration/ });
    expect(slider.getAttribute('min')).toBe('1');
    expect(slider.getAttribute('max')).toBe('300');
    expect(screen.getByRole('img', { name: 'Phase strip preview' })).toBeTruthy();
    fireEvent.change(slider, { target: { value: '25' } });
    // Live total before anything is committed.
    expect(screen.getByText('Cycle total: 45 s (baseline 40 s)')).toBeTruthy();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    fireEvent.blur(slider);
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(screen.getByText('+5 s vs baseline')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });
  it('a headway slider commits a bus route change and says what changed', async () => {
    const user = userEvent.setup();
    await open();
    await user.selectOptions(screen.getByLabelText('Bus route'), 'osm-route-1');
    const slider = screen.getByRole('slider', { name: /Headway: every/ });
    fireEvent.change(slider, { target: { value: '15' } });
    fireEvent.blur(slider);
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(screen.getByText(/Baseline: \d+ min\. Planned: 15 min\./)).toBeTruthy();
  });
});
