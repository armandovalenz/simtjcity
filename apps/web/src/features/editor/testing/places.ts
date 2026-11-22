// Test helpers for the Places dialog: open it from the inline summary, expand a place's details row,
// close it. Used by tests that used to select a zone in the inline drawing tool (labeled test code).
import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';

export const PLACES_TITLE = 'Places';

export async function openPlaces(user: UserEvent, readOnly = false): Promise<HTMLElement> {
  const [opener] = screen.getAllByRole('button', {
    name: readOnly ? 'View places' : 'Edit places',
  });
  if (opener === undefined) throw new Error('no places opener');
  await user.click(opener);
  return screen.findByRole('dialog', { name: PLACES_TITLE });
}

export function placeRow(dialog: HTMLElement, zoneId: string): HTMLElement {
  const row = Array.from(dialog.querySelectorAll<HTMLElement>('[data-row-key]')).find(
    (r) => r.getAttribute('data-row-key') === zoneId,
  );
  if (row === undefined) throw new Error(`no row for ${zoneId}`);
  return row;
}

/** Expand the details of one place (roads and corner coordinates) and return its row. */
export async function expandPlace(
  user: UserEvent,
  dialog: HTMLElement,
  zoneId: string,
): Promise<HTMLElement> {
  const row = placeRow(dialog, zoneId);
  const toggle = within(row).getByRole('button', { name: /^(Details of|Detalles de)/ });
  if (toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle);
  return row;
}

export async function closePlaces(user: UserEvent, dialog: HTMLElement): Promise<void> {
  await user.click(within(dialog).getByRole('button', { name: 'Done' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: PLACES_TITLE })).toBeNull();
  });
}
