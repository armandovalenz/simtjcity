// The Helper highlight is view-only: it never marks the editor dirty, it clears on Esc, dismiss and
// revision change, and it ignores unknown routes. Driven through the real EditorView.
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasUnsavedChanges } from '../session/editor-state';
import { useEditorState } from '../session/store';
import { captureAnnouncements, renderEditor } from '../testing/render';
import { useRouteHighlight, type RouteHighlight } from './route-highlight-store';

let capture: ReturnType<typeof captureAnnouncements>;
beforeEach(() => {
  capture = captureAnnouncements();
});
afterEach(() => {
  capture.restore();
});

let handle: RouteHighlight | null = null;
let dirty = (): boolean => false;
function Probe(): null {
  handle = useRouteHighlight();
  const state = useEditorState();
  dirty = () => hasUnsavedChanges(state);
  return null;
}

async function open(): Promise<void> {
  renderEditor({ mapChildren: <Probe /> }, capture.spoken);
  await screen.findByRole('listbox');
}

describe('Feature: 2d-editor AI Helper highlightTransitRoutes', () => {
  it('shows a text notice for a known route, ignores unknown ones, and stays clean', async () => {
    await open();
    let shown = -1;
    act(() => {
      shown = handle?.show(['osm-route-1', 'does-not-exist']) ?? -1;
    });
    expect(shown).toBe(1);
    expect(handle?.routeIds).toEqual(['osm-route-1']);
    expect(screen.getByTestId('route-highlight-notice').textContent).toMatch(/highlighting/i);
    expect(dirty()).toBe(false);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('ignores a request with only unknown routes', async () => {
    await open();
    act(() => {
      expect(handle?.show(['nope'])).toBe(0);
    });
    expect(screen.queryByTestId('route-highlight-notice')).toBeNull();
  });

  it('clears on the Clear button', async () => {
    const user = userEvent.setup();
    await open();
    act(() => {
      handle?.show(['osm-route-1']);
    });
    await user.click(screen.getByRole('button', { name: 'Clear highlight' }));
    expect(screen.queryByTestId('route-highlight-notice')).toBeNull();
  });

  it('clears on Escape', async () => {
    const user = userEvent.setup();
    await open();
    act(() => {
      handle?.show(['osm-route-1']);
    });
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('route-highlight-notice')).toBeNull();
    expect(dirty()).toBe(false);
  });
});
