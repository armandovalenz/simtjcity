// Requirement 30 component tests. A scripted Api_Client stands in for the server (a labeled fake,
// see testing/render.tsx); the real `POST /runs` handler is covered by services/simulation.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  captureAnnouncements,
  errorResult,
  okResult,
  renderEditor,
  type EditorRender,
  type RenderOptions,
  type Responder,
} from '../testing/render';

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});

const RUN = { runId: 'run-01hzzzzzzzzzzzzzzzzzzzzzzz' };
const LIVE = `/projects/prj-test0001/runs/${RUN.runId}/live`;

async function open(
  runs: Responder,
  o: RenderOptions & { versionsCreate?: Responder } = {},
): Promise<EditorRender> {
  const { versionsCreate, ...rest } = o;
  const view = renderEditor(
    {
      dataRouter: true,
      ...rest,
      scene: {
        ...rest.scene,
        override: {
          'runs.create': runs,
          ...(versionsCreate === undefined ? {} : { 'versions.create': versionsCreate }),
        },
      },
    },
    capture.spoken,
  );
  await screen.findByRole('listbox', { name: /road segments and intersections you can edit/i });
  return view;
}

const simulate = (name = 'Simulate'): HTMLElement => screen.getByRole('button', { name });
const runCalls = (view: EditorRender) => view.api.calls.filter((c) => c.id === 'runs.create');

async function editPhase(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(await screen.findByRole('option', { name: 'Intersection: b' }));
  const input = await screen.findByLabelText('Phase phase-0 duration (seconds)');
  await user.clear(input);
  await user.type(input, '40{Enter}');
}

describe('Feature: 2d-editor Simulate control (Requirement 30)', () => {
  it('confirms with the run parameters and the SYNTHETIC/SIMULATED labels, then creates the run and opens the live route (30.5 to 30.7)', async () => {
    const user = userEvent.setup();
    const view = await open(() => okResult(RUN, 202));
    const top = screen.getByTestId('editor-top-bar');
    expect(within(top).getByRole('button', { name: 'Simulate' })).toBeTruthy();
    await user.click(simulate());
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Duration: 60 min of simulated time (3600 s)')).toBeTruthy();
    expect(within(dialog).getByText('Seed: 42')).toBeTruthy();
    expect(within(dialog).getByText(/Synthetic demand demand-/)).toBeTruthy();
    expect(within(dialog).getByText('Simulated result, not observed traffic')).toBeTruthy();
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(runCalls(view)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Simulate' }));
    await waitFor(() => {
      expect(view.router?.state.location.pathname).toBe(LIVE);
    });
    const [call] = runCalls(view);
    expect(call?.body).toEqual({
      projectId: 'prj-test0001',
      scenarioId: 'scn-test0001',
      scenarioVersionId: 'v000001',
      seed: 42,
      durationSeconds: 3600,
      telemetry: true,
    });
    expect(call?.idempotencyKey).toBeTruthy();
  });

  it('Cancel sends nothing', async () => {
    const user = userEvent.setup();
    const view = await open(() => okResult(RUN, 202));
    await user.click(simulate());
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    );
    expect(runCalls(view)).toHaveLength(0);
    expect(view.router?.state.location.pathname).toBe('/');
  });

  it.each([
    [
      'RATE_LIMITED',
      429,
      'The daily run limit was reached. Try again tomorrow.',
      'You reached the daily limit of simulations. Try again tomorrow.',
      false,
    ],
    [
      'RATE_LIMITED',
      429,
      'Too many runs are active right now. Try again later.',
      'Too many simulations are running right now. Try again in a few minutes.',
      true,
    ],
    [
      'NETWORK_REVISION_MISMATCH',
      409,
      'x',
      'The demand of this scenario does not match its road network. Rebuild the demand and save a new version.',
      false,
    ],
  ] as const)(
    'shows the %s (%i) message and %s retry (30.8)',
    async (code, status, serverText, copy, retry) => {
      const user = userEvent.setup();
      const view = await open(() => {
        const r = errorResult(code, { status, retryable: retry });
        return r.ok
          ? r
          : {
              ok: false,
              error: { ...r.error, envelope: { ...r.error.envelope, message: serverText } },
            };
      });
      await user.click(simulate());
      await user.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Simulate' }),
      );
      expect(await screen.findByText(copy)).toBeTruthy();
      expect(screen.queryByText(serverText)).toBeNull();
      expect(screen.getByText(/Reference:/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Retry' }) !== null).toBe(retry);
      expect(view.router?.state.location.pathname).toBe('/');
    },
  );

  it('retries a 503 with the same Idempotency-Key and then opens the live route (30.9)', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    const view = await open(() => {
      attempts += 1;
      return attempts === 1
        ? errorResult('SERVICE_UNAVAILABLE', { status: 503, retryable: true })
        : okResult(RUN, 202);
    });
    await user.click(simulate());
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Simulate' }),
    );
    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(view.router?.state.location.pathname).toBe(LIVE);
    });
    const calls = runCalls(view);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.idempotencyKey).toBe(calls[0]?.idempotencyKey);
    expect(calls[1]?.body).toEqual(calls[0]?.body);
  });

  it('offers "Apply changes and simulate" with unsaved changes: saves first, then runs the new version (30.3)', async () => {
    const user = userEvent.setup();
    const view = await open(() => okResult(RUN, 202));
    await editPhase(user);
    expect(screen.queryByRole('button', { name: 'Simulate' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Apply changes and simulate' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(
      within(dialog).getByText('Your changes are saved as a new scenario version first.'),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Apply changes and simulate' }));
    await waitFor(() => {
      expect(view.router?.state.location.pathname).toBe(LIVE);
    });
    const ids = view.api.calls
      .map((c) => c.id)
      .filter((id) => id === 'versions.create' || id === 'runs.create');
    expect(ids).toEqual(['versions.create', 'runs.create']);
    expect((runCalls(view)[0]?.body as { scenarioVersionId: string }).scenarioVersionId).toBe(
      'v000002',
    );
  });

  it('does not run when the save of "Apply changes and simulate" fails', async () => {
    const user = userEvent.setup();
    const view = await open(() => okResult(RUN, 202), {
      versionsCreate: () => errorResult('SERVICE_UNAVAILABLE', { status: 503, retryable: true }),
    });
    await editPhase(user);
    await user.click(screen.getByRole('button', { name: 'Apply changes and simulate' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Apply changes and simulate',
      }),
    );
    await waitFor(() => {
      expect(view.api.calls.some((c) => c.id === 'versions.create')).toBe(true);
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(runCalls(view)).toHaveLength(0);
  });

  it('shows no control for a role without run.create (30.2)', async () => {
    await open(() => okResult(RUN, 202), { role: 'simtj-player' });
    expect(screen.queryByRole('button', { name: /simulate/i })).toBeNull();
  });

  it('is shown in es-MX as "Simular"', async () => {
    renderEditor({ locale: 'es-MX', dataRouter: true }, capture.spoken);
    expect(await screen.findByRole('button', { name: 'Simular' })).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'Escape' });
  });
});
