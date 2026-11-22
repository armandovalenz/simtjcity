// Unit tests for the Project overview and the Delete_Project_Dialog (task 15.9).
// Requirements: 21.1, 21.2, 21.3, 21.6, 21.7, 21.8, 21.9
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announce } from '../../shared/a11y/announce';
import { installEventBus } from '../../shared/events/use-bus';
import { installSessionReader } from '../../shared/session/active-session';
import {
  createRouter,
  deletionFixture,
  errorResponse,
  polyfillDialog,
  projectFixture,
  renderScreen,
  type ScreenOptions,
} from '../testing';
import { jsonResponse } from '../../shared/api/testing';
import { ProjectOverview } from './ProjectOverview';
import { ProjectScope } from './ProjectScope';

vi.mock('../../shared/a11y/announce', () => ({ announce: vi.fn(), registerLiveRegion: vi.fn() }));

const ID = 'prj-zona';
const NAME = 'Zona Rio';

beforeEach(() => {
  polyfillDialog();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  cleanup();
  installSessionReader(null);
  installEventBus(null);
});

function overview() {
  return (
    <Routes>
      <Route
        path="/projects/:projectId"
        element={
          <ProjectScope>
            <ProjectOverview />
          </ProjectScope>
        }
      />
      <Route path="/projects" element={<p data-testid="picker" />} />
    </Routes>
  );
}

const baseTable = {
  'GET /projects/:projectId': () => jsonResponse(200, projectFixture(ID, NAME)),
};

function show(table: Parameters<typeof createRouter>[0], o: Partial<ScreenOptions> = {}) {
  return renderScreen(overview(), {
    path: `/projects/${ID}`,
    responder: createRouter({ ...baseTable, ...table }),
    ...o,
  });
}

async function openDialog(user: ReturnType<typeof userEvent.setup> | null = null) {
  await screen.findByRole('heading', { name: NAME });
  const button = screen.getByRole('button', { name: 'Delete project' });
  if (user === null) fireEvent.click(button);
  else await user.click(button);
  return screen.getByRole('alertdialog');
}

describe('ProjectOverview', () => {
  it('shows the name and the creation date, and no scenario-creation control (WS-7)', async () => {
    show({});
    expect(await screen.findByRole('heading', { name: NAME })).toBeTruthy();
    expect(screen.getByText(/Created /)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /scenario/i })).toBeNull();
  });

  it('shows "Delete project" to the Admin (21.1)', async () => {
    show({}, { role: 'simtj-admin' });
    await screen.findByRole('heading', { name: NAME });
    expect(screen.getByRole('button', { name: 'Delete project' })).toBeTruthy();
  });

  it.each(['simtj-scenario-admin', 'simtj-scenario-runner', 'simtj-player'] as const)(
    'shows no "Delete project" to %s and sends no DELETE (21.2)',
    async (role) => {
      const s = show({}, { role });
      await screen.findByRole('heading', { name: NAME });
      expect(screen.queryByRole('button', { name: 'Delete project' })).toBeNull();
      expect(s.requests('DELETE', '/projects')).toHaveLength(0);
    },
  );
});

describe('Delete_Project_Dialog', () => {
  it('shows the 21.3 text and the recovery note with 30 days for dev (21.3, WS-18)', async () => {
    show({}, { config: { envName: 'dev' } });
    const dialog = await openDialog();
    expect(dialog.textContent).toContain(
      `Delete ${NAME}? This deletes all of its study areas, scenarios, scenario versions, runs and results. It can't be undone.`,
    );
    expect(dialog.textContent).toContain('recoverable by an operator for 30 days');
    expect(within(dialog).getByLabelText('Type the project name to confirm')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('names 90 days for demo (WS-18)', async () => {
    show({}, { config: { envName: 'demo' } });
    const dialog = await openDialog();
    expect(dialog.textContent).toContain('recoverable by an operator for 90 days');
  });

  it('enables "Delete project" only for the exact name (21.4)', async () => {
    const user = userEvent.setup();
    show({});
    const dialog = await openDialog(user);
    const confirm = within(dialog).getByRole('button', { name: 'Delete project' });
    const input = within(dialog).getByLabelText('Type the project name to confirm');
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await user.type(input, 'zona rio');
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await user.clear(input);
    await user.type(input, NAME);
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
  });

  it('Cancel closes the dialog and sends nothing (21.9)', async () => {
    const user = userEvent.setup();
    const s = show({});
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(s.requests('DELETE', '/projects')).toHaveLength(0);
  });

  it('polls every 5 s, then navigates, clears the cache and announces once (21.6, 21.7)', async () => {
    const records = ['DELETING', 'DELETING', 'DELETED'] as const;
    let polls = 0;
    const s = show({
      'DELETE /projects/:projectId': () => jsonResponse(202, deletionFixture(ID, 'DELETING')),
      'GET /projects/:projectId/deletion': () => {
        const status = records[Math.min(polls + 1, 2)] ?? 'DELETED';
        polls += 1;
        return jsonResponse(200, deletionFixture(ID, status));
      },
    });
    const dialog = await openDialog();
    // Fake only timers; promises keep running.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.change(within(dialog).getByLabelText('Type the project name to confirm'), {
      target: { value: NAME },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete project' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(s.requests('DELETE', `/projects/${ID}`)).toHaveLength(1);
    expect(within(dialog).getByText('Deleting project…')).toBeTruthy();
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled).toBe(
      true,
    );
    expect(s.requests('GET', `/projects/${ID}/deletion`)).toHaveLength(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4999);
    });
    expect(s.requests('GET', `/projects/${ID}/deletion`)).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(s.requests('GET', `/projects/${ID}/deletion`)).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(s.requests('GET', `/projects/${ID}/deletion`)).toHaveLength(2);

    expect(s.location()).toBe('/projects');
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith('Project deleted.');
    expect(s.setProjectActive).toHaveBeenLastCalledWith(null);
    expect(s.reader.getSnapshot().activeProjectId).toBeNull();
    expect(s.reader.getSnapshot().visibleProjectIds.size).toBe(0);
  });

  it('ignores Escape while deleting (21.6)', async () => {
    const s = show({
      'DELETE /projects/:projectId': () => jsonResponse(202, deletionFixture(ID, 'DELETING')),
    });
    const dialog = await openDialog();
    fireEvent.change(within(dialog).getByLabelText('Type the project name to confirm'), {
      target: { value: NAME },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete project' }));
    await within(dialog).findByText('Deleting project…');
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('alertdialog')).toBeTruthy();
    expect(s.requests('DELETE', `/projects/${ID}`)).toHaveLength(1);
  });

  it('409 PROJECT_HAS_ACTIVE_RUNS shows the WS-19 text and "Try again" re-sends the same key (21.8)', async () => {
    const s = show({
      'DELETE /projects/:projectId': () => errorResponse('PROJECT_HAS_ACTIVE_RUNS'),
    });
    const dialog = await openDialog();
    fireEvent.change(within(dialog).getByLabelText('Type the project name to confirm'), {
      target: { value: NAME },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete project' }));
    await within(dialog).findByText(/still running/);
    expect(dialog.textContent).toContain('Reference: ');
    const retry = within(dialog).getAllByRole('button', { name: 'Try again' });
    expect(retry).toHaveLength(1);
    // Cancel is enabled again.
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled).toBe(
      false,
    );
    fireEvent.click(retry[0] as HTMLElement);
    await waitFor(() => {
      expect(s.requests('DELETE', `/projects/${ID}`)).toHaveLength(2);
    });
    const [first, second] = s.requests('DELETE', `/projects/${ID}`);
    expect(first?.headers['Idempotency-Key']).toBeTruthy();
    expect(second?.headers['Idempotency-Key']).toBe(first?.headers['Idempotency-Key']);
    expect(announce).not.toHaveBeenCalled();
  });

  it('a FAILED record shows PROJECT_DELETION_FAILED and announces nothing (21.8)', async () => {
    show({
      'DELETE /projects/:projectId': () => jsonResponse(200, deletionFixture(ID, 'FAILED')),
    });
    const dialog = await openDialog();
    fireEvent.change(within(dialog).getByLabelText('Type the project name to confirm'), {
      target: { value: NAME },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete project' }));
    await within(dialog).findByText('The project could not be fully deleted. Try again.');
    expect(announce).not.toHaveBeenCalled();
  });
});
