// Test helpers for the Entrances and exits dialog: open it from the inline summary, mark the one
// road of the fixture's outside place, close it. Used by tests that used to click the inline
// checkboxes and radios (labeled test code, not product code).
import { screen, waitFor, within } from '@testing-library/react';
import { expect } from 'vitest';
import type { UserEvent } from '@testing-library/user-event';

export const ENTRANCES_TITLE = 'Entrances and exits';

export async function openEntrances(user: UserEvent, readOnly = false): Promise<HTMLElement> {
  // The Setup step and the Advanced section both carry the summary; the step's comes first.
  const [opener] = screen.getAllByRole('button', {
    name: readOnly ? 'View entrances and exits' : 'Edit entrances and exits',
  });
  if (opener === undefined) throw new Error('no entrances opener');
  await user.click(opener);
  return screen.findByRole('dialog', { name: ENTRANCES_TITLE });
}

export async function closeDialog(user: UserEvent, dialog: HTMLElement): Promise<void> {
  await user.click(within(dialog).getByRole('button', { name: 'Done' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: ENTRANCES_TITLE })).toBeNull();
  });
}

/** Choose "Enter", "Leave", "Both" or "Not used" for the only road, then close the dialog. */
export async function markOnlyRoad(user: UserEvent, choice: string): Promise<void> {
  const dialog = await openEntrances(user);
  await user.click(within(dialog).getByRole('radio', { name: choice }));
  await closeDialog(user, dialog);
}
