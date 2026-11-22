// The entrances and exits summary and dialog (modal lists). Behind a scripted Api_Client (a labeled
// fake); jsdom with the dialog polyfill of `renderEditor`, so the one-line layout is checked in
// `zones-demand.browser.test.tsx`. Covers the summary, open and close with focus return, edits through
// the existing event, a read-only role, the filter, a single modal at a time, a map link that closes
// the dialog and a Back chip that reopens it on the same row, and axe in both locales.
import type { Role } from '@simtj/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDialogBridge } from '../../shared-ui/dialog-bridge';
import { captureAnnouncements, renderEditor } from '../../testing/render';
import { dialogTargetFor } from '../../demand/logic/od-open-target';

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

const EDIT = 'Edit entrances and exits';
const dialog = (): HTMLElement => screen.getByRole('dialog', { name: 'Entrances and exits' });
async function open(role?: Role): Promise<void> {
  renderEditor(role === undefined ? {} : { role }, capture.spoken);
  await screen.findByRole('heading', { name: 'Trips between places' });
}
const opener = (name = EDIT): HTMLElement => {
  const [first] = screen.getAllByRole('button', { name });
  if (first === undefined) throw new Error(`no ${name}`);
  return first;
};
async function axeViolations(): Promise<string[]> {
  const results = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

describe('inline summary', () => {
  it('states the counts and has the button, with no list of roads', async () => {
    await open();
    expect(screen.getByText('1 of 1 roads marked · 1 entrances, 1 exits')).toBeTruthy();
    expect(opener()).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Enter' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('a role without trafficInput.* gets "View entrances and exits"', async () => {
    await open('simtj-player');
    const user = userEvent.setup();
    await user.click(opener('View entrances and exits'));
    const d = dialog();
    expect(within(d).queryAllByRole('radio')).toHaveLength(0);
    expect(within(d).getByText('Cars enter and leave here')).toBeTruthy();
  });
});

describe('dialog', () => {
  it('opens as a modal with table headers, links and a radio group; Done and Escape return focus', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(opener());
    const d = dialog();
    expect(within(d).getByRole('table', { name: 'Entrances and exits' })).toBeTruthy();
    expect(within(d).getByRole('columnheader', { name: 'Road' })).toBeTruthy();
    expect(within(d).getByRole('button', { name: 'Show Otay on the map' })).toBeTruthy();
    const group = within(d).getByRole('radiogroup', { name: /\(Otay\)$/ });
    expect(
      within(group)
        .getAllByRole('radio')
        .map((r) => (r as HTMLInputElement).labels?.[0]?.textContent),
    ).toEqual(['Enter', 'Leave', 'Both', 'Not used']);
    expect(document.activeElement).toBe(within(group).getByRole('radio', { name: 'Enter' }));
    await user.click(within(d).getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(opener());
    await user.click(opener());
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(opener());
  });

  it('a choice reaches the draft and the summary through trafficInputSet', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(opener());
    await user.click(within(dialog()).getByRole('radio', { name: 'Leave' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.getByText('1 of 1 roads marked · 0 entrances, 1 exits')).toBeTruthy();
    });
  });

  it('the filter narrows the table and says when nothing matches', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(opener());
    const d = dialog();
    await user.type(
      within(d).getByRole('searchbox', { name: 'Filter by place or road name' }),
      'zzz',
    );
    expect(within(d).getByText('No place or road matches.')).toBeTruthy();
    await user.clear(within(d).getByRole('searchbox'));
    await user.type(within(d).getByRole('searchbox'), 'otay');
    expect(within(d).getByRole('radiogroup')).toBeTruthy();
    await user.click(within(d).getByRole('checkbox', { name: 'Only places with problems' }));
    expect(within(d).getByText('No place or road matches.')).toBeTruthy();
  });

  it('does not open over another open dialog', async () => {
    const user = userEvent.setup();
    await open();
    const other = document.createElement('dialog');
    other.setAttribute('open', '');
    other.setAttribute('aria-label', 'Other');
    document.body.append(other);
    await user.click(opener());
    expect(screen.queryByRole('dialog', { name: 'Entrances and exits' })).toBeNull();
    other.remove();
    await user.click(opener());
    expect(dialog()).toBeTruthy();
  });

  it('a place link closes the dialog, highlights the place and leaves a Back chip that reopens the same row', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(opener());
    await user.click(within(dialog()).getByRole('button', { name: 'Show Otay on the map' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(capture.spoken.some((s) => s.includes('Otay'))).toBe(true);
    const chip = screen.getByRole('button', { name: 'Back to Entrances and exits' });
    expect(document.activeElement).toBe(chip);
    await user.click(chip);
    await screen.findByRole('dialog', { name: 'Entrances and exits' });
    expect(screen.queryByTestId('dialog-back-chip')).toBeNull();
    expect((document.activeElement as HTMLInputElement).type).toBe('radio');
  });

  it('a road link reopens on its own row, and Escape dismisses the chip', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(opener());
    const links = within(dialog()).getAllByRole('button', { name: /^Show .* on the map$/ });
    // Place link first, then the road link.
    await user.click(links[1] as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'Back to Entrances and exits' }));
    await screen.findByRole('dialog');
    expect(document.activeElement?.closest('[data-row-key]')).not.toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await user.click(opener());
    await user.click(
      within(dialog()).getAllByRole('button', { name: /^Show .* on the map$/ })[1] as HTMLElement,
    );
    await screen.findByTestId('dialog-back-chip');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByTestId('dialog-back-chip')).toBeNull();
    });
  });
});

describe('To do targets', () => {
  it('maps entrance and exit field tokens to the entrances dialog and a row', () => {
    expect(dialogTargetFor('field:entrance:zone-a')).toEqual({
      dialog: 'entrances',
      focus: 'first',
      rowKey: 'zone-a',
    });
    expect(dialogTargetFor('field:exit:zone-a')?.dialog).toBe('entrances');
    expect(dialogTargetFor('field:tripVolume')?.dialog).toBe('trips');
    expect(dialogTargetFor('field:addPlace')).toBeNull();
    expect(dialogTargetFor(null)).toBeNull();
  });
});

describe('axe in both locales', () => {
  it.each([
    ['en-US', EDIT],
    ['es-MX', 'Editar entradas y salidas'],
  ] as const)('%s: the open dialog has no serious violations', async (locale, label) => {
    const user = userEvent.setup();
    renderEditor({ locale }, capture.spoken);
    const [button] = await screen.findAllByRole('button', { name: label });
    await user.click(button as HTMLElement);
    await screen.findByRole('dialog');
    expect(await axeViolations()).toEqual([]);
  });
});
