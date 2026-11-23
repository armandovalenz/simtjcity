// Latest-run chip: status text and links per status, polling, immediate link after Simulate, and
// permission hiding. A scripted Api_Client stands in for the server (see testing/render.tsx).
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureAnnouncements,
  okResult,
  renderEditor,
  type EditorRender,
  type RenderOptions,
  type Responder,
} from '../testing/render';
import { RUN_CHIP_POLL_MS } from './LatestRunChip';
let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
  vi.useRealTimers();
});
const P = '/projects/prj-test0001';
const run = (n: number, status: string, createdAt = `2026-10-30T10:00:0${String(n)}Z`) => ({
  runId: `run-0${String(n)}zzzzzzzzzzzzzzzzzzzzzz`,
  status,
  createdAt,
});
const id = (n: number): string => `run-0${String(n)}zzzzzzzzzzzzzzzzzzzzzz`;
const page = (...items: unknown[]) => okResult({ items, nextCursor: null });
async function open(
  list: Responder,
  extra: Record<string, Responder> = {},
  o: RenderOptions = {},
): Promise<EditorRender> {
  const view = renderEditor(
    {
      dataRouter: true,
      ...o,
      scene: { ...o.scene, override: { 'runs.list': list, ...extra } },
    },
    capture.spoken,
  );
  await screen.findByTestId('editor-top-bar');
  return view;
}
const chip = (): HTMLElement => screen.getByTestId('latest-run-chip');
const href = (name: string): string | null =>
  within(chip()).getByRole('link', { name }).getAttribute('href');
describe('Feature: 2d-editor latest-run chip', () => {
  it('shows nothing when the scenario has no run', async () => {
    await open(() => page());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('latest-run-chip')).toBeNull();
  });
  it.each(['CREATED', 'VALIDATING', 'QUEUED', 'PREPARING', 'RUNNING', 'FINALIZING'])(
    '%s: running text and a Watch progress link to the live route',
    async (status) => {
      await open(() => page(run(1, 'SUCCEEDED'), run(2, status)));
      await screen.findByTestId('latest-run-chip');
      expect(within(chip()).getByRole('status').textContent).toMatch(
        new RegExp(`^Simulation running · ${status.toLowerCase()}$`),
      );
      expect(href('Watch progress')).toBe(`${P}/runs/${id(2)}/live`);
      expect(within(chip()).queryByRole('link', { name: /replay/i })).toBeNull();
    },
  );
  it('SUCCEEDED: Last run: Succeeded with Replay 3D and Replay 2D', async () => {
    await open(() => page(run(2, 'SUCCEEDED'), run(1, 'FAILED')));
    await screen.findByTestId('latest-run-chip');
    expect(within(chip()).getByRole('status').textContent).toBe('Last run: Succeeded');
    expect(href('Replay 3D')).toBe(`${P}/playback?runId=${id(2)}&view=3d`);
    expect(href('Replay 2D')).toBe(`${P}/playback?runId=${id(2)}&view=2d`);
  });
  it.each(['FAILED', 'CANCELLED'])('%s: Last run failed with a Details link', async (status) => {
    await open(() => page(run(1, status)));
    await screen.findByTestId('latest-run-chip');
    expect(within(chip()).getByRole('status').textContent).toBe('Last run failed');
    expect(href('Details')).toBe(`${P}/runs/${id(1)}/live`);
  });
  it('is translated in es-MX', async () => {
    await open(() => page(run(1, 'SUCCEEDED')), {}, { locale: 'es-MX' });
    await screen.findByTestId('latest-run-chip');
    expect(href('Reproducir en 3D')).toBe(`${P}/playback?runId=${id(1)}&view=3d`);
  });
  it('polls every 10 s while in progress and stops at a terminal status', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let reads = 0;
    const view = await open(() => {
      reads += 1;
      return page(run(1, reads < 3 ? 'RUNNING' : 'SUCCEEDED'));
    });
    await screen.findByTestId('latest-run-chip');
    const count = (): number => view.api.calls.filter((c) => c.id === 'runs.list').length;
    expect(count()).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(RUN_CHIP_POLL_MS - 1));
    expect(count()).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(count()).toBe(2);
    await act(() => vi.advanceTimersByTimeAsync(RUN_CHIP_POLL_MS));
    expect(count()).toBe(3);
    await waitFor(() => {
      expect(chip().getAttribute('data-run-status')).toBe('SUCCEEDED');
    });
    await act(() => vi.advanceTimersByTimeAsync(RUN_CHIP_POLL_MS * 3));
    expect(count()).toBe(3);
  });
  it('does not poll while the tab is hidden', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const view = await open(() => page(run(1, 'RUNNING')));
    await screen.findByTestId('latest-run-chip');
    const count = (): number => view.api.calls.filter((c) => c.id === 'runs.list').length;
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(() => vi.advanceTimersByTimeAsync(RUN_CHIP_POLL_MS * 2));
    expect(count()).toBe(1);
    visibility.mockReturnValue('visible');
    await act(() => vi.advanceTimersByTimeAsync(RUN_CHIP_POLL_MS));
    expect(count()).toBe(2);
  });
  it('shows the Watch progress link at once for a run started here, and again after coming back', async () => {
    const user = userEvent.setup();
    // The list never returns the new run: the link comes from the remembered run id alone.
    const view = await open(() => page(), {
      'runs.create': () => okResult({ runId: id(7) }, 202),
    });
    await user.click(screen.getByRole('button', { name: 'Simulate' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Simulate' }));
    await waitFor(() => {
      expect(view.router?.state.location.pathname).toBe(`${P}/runs/${id(7)}/live`);
    });
    await act(() => view.router?.navigate('/?scenarioId=scn-test0001') ?? Promise.resolve());
    await screen.findByTestId('editor-top-bar');
    await screen.findByTestId('latest-run-chip');
    expect(chip().getAttribute('data-run-id')).toBe(id(7));
    expect(href('Watch progress')).toBe(`${P}/runs/${id(7)}/live`);
  });
  it('hides live links for a role without run.viewLive but keeps replay links', async () => {
    await open(() => page(run(1, 'RUNNING')), {}, { role: 'simtj-player' });
    await screen.findByTestId('latest-run-chip');
    expect(within(chip()).getByRole('status').textContent).toMatch(/^Simulation running/);
    expect(within(chip()).queryByRole('link')).toBeNull();
  });
  it('hides replay links for a role without run.replay', async () => {
    // Every shipped role has run.replay; a signed-out session has none.
    await open(() => page(run(1, 'SUCCEEDED')), {}, { role: null });
    await new Promise((r) => setTimeout(r, 20));
    expect(within(chip()).queryByRole('link')).toBeNull();
  });
});
