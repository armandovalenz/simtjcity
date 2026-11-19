// Browser smoke for the Simulate control (Requirement 30) on a real page: the button is in the top
// bar, the confirmation dialog traps focus with Cancel focused, and axe finds no violation in either.
// Real: MapLibre, native <dialog>, axe-core with color-contrast. Scripted: the Api_Client (a labeled
// fake in testing/render.tsx). This is not an end-to-end run against `POST /runs`.
import axe from 'axe-core';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../../shared/theme/theme.css';
import { captureAnnouncements, okResult, renderEditor } from './testing/render';

const STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef1f4' } }],
};
const STYLE_URL = `data:application/json,${encodeURIComponent(JSON.stringify(STYLE))}`;

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements({ stubCanvas: false, syncFrames: false });
});
afterEach(() => {
  cleanup();
  capture.restore();
});

async function expectNoViolations(root: Element): Promise<void> {
  const results = await axe.run(root, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
  });
  const message = results.violations
    .map(
      (v) =>
        `${v.id}: ${v.nodes
          .slice(0, 3)
          .map((n) => n.target.join(' '))
          .join(' | ')}`,
    )
    .join('\n');
  expect(results.violations, message).toEqual([]);
}

describe('Feature: 2d-editor Simulate control, browser (Requirement 30.12)', () => {
  it('shows "Simulate" in the top bar, opens the confirmation with Cancel focused, and passes axe', async () => {
    const user = userEvent.setup();
    renderEditor(
      {
        config: { tileStyleUrl: STYLE_URL },
        polyfillDialog: false,
        dataRouter: true,
        scene: {
          override: {
            'runs.create': () => okResult({ runId: 'run-01hzzzzzzzzzzzzzzzzzzzzzzz' }, 202),
          },
        },
      },
      capture.spoken,
    );
    await screen.findByRole('listbox', {}, { timeout: 15_000 });
    const top = screen.getByTestId('editor-top-bar');
    const button = within(top).getByRole('button', { name: 'Simulate' });
    expect(button.matches(':disabled')).toBe(false);
    await expectNoViolations(
      document.querySelector('section[aria-labelledby="ed-title"]') ?? document.body,
    );
    await user.click(button);
    const dialog = await screen.findByRole('alertdialog');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    await expectNoViolations(dialog);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});
