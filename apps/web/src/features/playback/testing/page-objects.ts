// Page objects for `integration-owner` (task 20.4). Role- and name-based locators that match the
// accessible names the playback view renders in `en-US`; they hold no test framework dependency, so
// a Playwright spec can pass its own `page`.
export interface Locatable {
  getByRole(role: string, options?: { name?: string | RegExp }): unknown;
  getByText(text: string | RegExp): unknown;
}

export const PLAYBACK_PATH = (projectId: string, runId?: string): string =>
  `/projects/${projectId}/playback${runId === undefined ? '' : `?runId=${runId}`}`;

export function playbackPage(page: Locatable) {
  return {
    play: () => page.getByRole('button', { name: 'Play' }),
    pause: () => page.getByRole('button', { name: 'Pause' }),
    stepBack: () => page.getByRole('button', { name: 'Step back' }),
    stepForward: () => page.getByRole('button', { name: 'Step forward' }),
    timeSlider: () => page.getByRole('slider', { name: 'Simulation time' }),
    speed: () => page.getByRole('combobox', { name: 'Playback speed' }),
    terrainToggle: () => page.getByRole('button', { name: 'Terrain' }),
    open2d: () => page.getByRole('link', { name: 'Open 2D view' }),
    openReplay: () => page.getByRole('button', { name: 'Open replay' }),
    sceneSummary: () => page.getByRole('heading', { name: 'Scene summary' }),
    noRun: () => page.getByText('No run loaded'),
    waitingForLive: () => page.getByText('Waiting for live samples.'),
  } as const;
}
