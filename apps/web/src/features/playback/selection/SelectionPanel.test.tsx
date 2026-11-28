// Keyboard path of the selection (P0): the combobox, the list with remove buttons, Clear, and the
// polite live region, over a real controller and the shared fixture index.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { EDGE_METRICS, INDEX } from '../testing/selection-fixtures';
import { createSelectionController, type SelectionController } from './selection-controller';
import { SelectionInfoCard } from './SelectionInfoCard';
import { SelectionPanel } from './SelectionPanel';

afterEach(cleanup);

const env = (language: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [language],
  document: { documentElement: document.documentElement },
});

function setup(language: Locale = 'en-US'): { controller: SelectionController } {
  const controller = createSelectionController();
  controller.setIndex(INDEX);
  const ui: ReactElement = (
    <I18nProvider environment={env(language)}>
      <SelectionPanel controller={controller} />
      <SelectionInfoCard controller={controller} edgeMetrics={EDGE_METRICS} />
    </I18nProvider>
  );
  render(ui);
  return { controller };
}

const combobox = (): HTMLInputElement => screen.getByRole<HTMLInputElement>('combobox');
const type = (value: string): void => {
  fireEvent.focus(combobox());
  fireEvent.change(combobox(), { target: { value } });
};

describe('selection combobox', () => {
  it('has an accessible name and the ARIA 1.2 combobox attributes', () => {
    setup();
    const input = combobox();
    expect(screen.getByLabelText('Find a road segment, intersection or traffic signal')).toBe(
      input,
    );
    expect(input.getAttribute('aria-autocomplete')).toBe('list');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    type('rev');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-controls')).toBe(screen.getByRole('listbox').id);
  });

  it('finds a road segment by street name and selects it with the keyboard', () => {
    const { controller } = setup();
    type('revolucion');
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]?.getAttribute('aria-label')).toBe('Avenida Revolución, road segment');
    expect(combobox().getAttribute('aria-activedescendant')).toBe(options[0]?.id);
    fireEvent.keyDown(combobox(), { key: 'Enter' });
    expect(controller.snapshot().ids.edges).toEqual(['e1']);
    expect(controller.snapshot().active).toEqual({ kind: 'edge', id: 'e1' });
    // The list closes and the query resets.
    expect(combobox().value).toBe('');
    expect(combobox().getAttribute('aria-expanded')).toBe('false');
  });

  it('moves with the arrow keys and picks an intersection or a traffic signal by id', () => {
    const { controller } = setup();
    type('1');
    // Signals first, then intersections, then road segments.
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([
      'tls-1, traffic signal',
      'j1, intersection',
      'Avenida Revolución, road segment',
    ]);
    fireEvent.keyDown(combobox(), { key: 'ArrowDown' });
    fireEvent.keyDown(combobox(), { key: 'Enter' });
    expect(controller.snapshot().ids).toEqual({ edges: [], junctions: ['j1'], signals: [] });
    type('tls');
    fireEvent.keyDown(combobox(), { key: 'Enter' });
    // Picks from the list add to the selection: a keyboard user has no shift+click.
    expect(controller.snapshot().ids).toEqual({ edges: [], junctions: ['j1'], signals: ['tls-1'] });
  });

  it('ArrowUp does not go past the first option; Esc closes the list before anything else', () => {
    const { controller } = setup();
    type('e');
    fireEvent.keyDown(combobox(), { key: 'ArrowUp' });
    expect(screen.getAllByRole('option')[0]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(combobox(), { key: 'Escape' });
    expect(combobox().getAttribute('aria-expanded')).toBe('false');
    expect(controller.snapshot().ids.edges).toEqual([]);
  });

  it('says "No matches." in a polite status when nothing matches', () => {
    setup();
    type('zzz');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('No matches.').getAttribute('aria-live')).toBe('polite');
  });

  it('selects with the pointer too', () => {
    const { controller } = setup();
    type('calle');
    fireEvent.click(screen.getByRole('option', { name: 'Calle Primera, road segment' }));
    expect(controller.snapshot().ids.edges).toEqual(['e2']);
  });
});

describe('selected list', () => {
  it('lists the selected items with a remove button each, and removes by keyboard-reachable buttons', () => {
    const { controller } = setup();
    act(() => {
      controller.select({ kind: 'edge', id: 'e1' }, false);
      controller.select({ kind: 'junction', id: 'j2' }, true);
    });
    const list = screen.getByRole('list', { name: 'Selected on the map' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Remove Avenida Revolución, road segment, from the selection',
      }),
    );
    expect(controller.snapshot().ids).toEqual({ edges: [], junctions: ['j2'], signals: [] });
  });

  it('Clear selection empties the list and is disabled when there is nothing to clear', () => {
    const { controller } = setup();
    const clear = screen.getByRole('button', { name: 'Clear selection' });
    expect((clear as HTMLButtonElement).disabled).toBe(true);
    act(() => {
      controller.select({ kind: 'edge', id: 'e1' }, false);
    });
    expect((clear as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(clear);
    expect(controller.snapshot().ids.edges).toEqual([]);
    expect(screen.queryByText(/Nothing selected/)).not.toBeNull();
  });

  it('choosing an item from the list makes it the one the card describes', () => {
    const { controller } = setup();
    act(() => {
      controller.select({ kind: 'edge', id: 'e1' }, false);
      controller.select({ kind: 'edge', id: 'e2' }, true);
    });
    expect(screen.getByTestId('selection-info-card').textContent).toContain('Calle Primera');
    fireEvent.click(
      screen.getByRole('button', { name: 'Show details: Avenida Revolución, road segment' }),
    );
    expect(screen.getByTestId('selection-info-card').textContent).toContain('Avenida Revolución');
  });
});

describe('live region', () => {
  const live = (): HTMLElement => screen.getByTestId('selection-live');

  it('is a polite status that announces each change', () => {
    const { controller } = setup();
    expect(live().getAttribute('role')).toBe('status');
    expect(live().getAttribute('aria-live')).toBe('polite');
    act(() => {
      controller.select({ kind: 'edge', id: 'e1' }, false);
    });
    expect(live().textContent).toContain('Selected road segment: Avenida Revolución.');
    act(() => {
      controller.select({ kind: 'signal', id: 'tls-1' }, true);
    });
    expect(live().textContent).toContain('Added traffic signal: tls-1. 2 selected.');
    act(() => {
      controller.remove({ kind: 'edge', id: 'e1' });
    });
    expect(live().textContent).toContain('Removed road segment: Avenida Revolución. 1 selected.');
    act(() => {
      controller.clear();
    });
    expect(live().textContent).toContain('Selection cleared.');
  });

  it('announces the cap', () => {
    const { controller } = setup();
    act(() => {
      for (let i = 0; i < 51; i += 1)
        controller.select({ kind: 'edge', id: `x${String(i)}` }, true);
    });
    expect(controller.snapshot().ids.edges).toHaveLength(50);
    expect(live().textContent).toContain('Limit reached: at most 50 of each kind can be selected.');
  });

  it('speaks Spanish with the product words', () => {
    const { controller } = setup('es-MX');
    act(() => {
      controller.select({ kind: 'junction', id: 'j1' }, false);
    });
    expect(live().textContent).toContain('Seleccionado: intersección j1.');
    expect(screen.getByLabelText('Buscar un tramo de calle, intersección o semáforo')).toBe(
      screen.getByRole('combobox'),
    );
  });
});
