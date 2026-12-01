// The info card says only what the replay data carries, leads with street names and counts, keeps
// raw ids in "Technical details", labels congestion as simulated, and can be docked, expanded and
// closed from the keyboard.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { EDGE_METRICS, INDEX, ROADS, SIGNALS } from '../testing/selection-fixtures';
import { createSelectionController, type SelectionController } from './selection-controller';
import type { EdgeMetrics } from '../session/edge-metrics';
import type { SelectionItem } from './selection-model';
import { buildSelectionIndex } from './selection-index';
import { congestionOf, describeItem, streetNamesAt } from './selection-info';
import { SelectionInfoCard, type SelectionInfoCardProps } from './SelectionInfoCard';

afterEach(cleanup);

const env = (language: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [language],
  document: { documentElement: document.documentElement },
});

/** A joined signal as SUMO names it: a long raw id over three known and one unknown junction. */
const JOINED_ID = 'joinedS_353284175_353308918_5371543894_5371543902_#3more';
const CLUSTER_ID = 'cluster_4689842620_4689842621_4689842622';
const JOINED_INDEX = buildSelectionIndex(ROADS, [
  ...SIGNALS,
  {
    tlsId: JOINED_ID,
    junctionIds: ['j1', 'j2', 'j3', CLUSTER_ID],
    position: [-117.0, 32.5],
    linkCount: 48,
  },
]);

function mount(
  item: SelectionItem | null,
  metrics: EdgeMetrics | null = EDGE_METRICS,
  language: Locale = 'en-US',
  extra: Partial<SelectionInfoCardProps> = {},
  index = JOINED_INDEX,
): { controller: SelectionController; text: () => string } {
  const controller = createSelectionController();
  controller.setIndex(index);
  render(
    <I18nProvider environment={env(language)}>
      <SelectionInfoCard controller={controller} edgeMetrics={metrics} {...extra} />
    </I18nProvider>,
  );
  if (item !== null) {
    act(() => {
      controller.select(item, false);
    });
  }
  return {
    controller,
    text: () => screen.getByTestId('selection-info-card').textContent,
  };
}

const card = (): HTMLElement => screen.getByTestId('selection-info-card');
const technical = (): HTMLDetailsElement =>
  screen.getByTestId<HTMLDetailsElement>('selection-card-technical');
/** The card's text outside the closed "Technical details" disclosure. */
function summaryText(): string {
  const clone = card().cloneNode(true) as HTMLElement;
  clone.querySelector('[data-testid="selection-card-technical"]')?.remove();
  return clone.textContent;
}
const live = (): string => screen.getByTestId('selection-live').textContent;

describe('road segment card', () => {
  it('shows name, lanes, length and the simulated whole-run congestion class; the id is technical', () => {
    const { text } = mount({ kind: 'edge', id: 'e1' });
    expect(text()).toContain('Selected road segment');
    expect(text()).toContain('Avenida Revolución');
    expect(text()).toContain('Lanes: 2');
    expect(text()).toContain('Length: 111 m');
    // 12 % mean occupancy is the "Heavy" class of the congestion ramp (10 % and over).
    expect(text()).toContain('Whole-run congestion: Heavy (12 % mean occupancy)');
    expect(text()).toContain(
      'Simulated whole-run average over synthetic demand, not observed traffic.',
    );
    expect(summaryText()).not.toContain('Id');
    expect(technical().open).toBe(false);
    const id = within(technical()).getByTestId('selection-card-id');
    expect(id.textContent).toBe('e1');
    expect(id.getAttribute('title')).toBe('e1');
  });

  it('omits the lane line when the data has no lane count, and names an unnamed segment', () => {
    const { text } = mount({ kind: 'edge', id: 'e2' });
    expect(text()).not.toContain('Lanes:');
    expect(text()).toContain('Whole-run congestion: Free-flowing (0.5 % mean occupancy)');
    cleanup();
    const unnamed = mount({ kind: 'edge', id: 'e3' });
    expect(unnamed.text()).toContain('Unnamed road segment');
  });

  it('says there is no data for a segment without a metrics row, and when the run has none at all', () => {
    expect(mount({ kind: 'edge', id: 'e3' }).text()).toContain(
      'Whole-run congestion: no data for this road segment.',
    );
    cleanup();
    expect(mount({ kind: 'edge', id: 'e1' }, null).text()).toContain(
      'Whole-run congestion: this run has no per-road-segment metrics.',
    );
  });

  it('never prints a number it was not given', () => {
    const { text } = mount({ kind: 'edge', id: 'e3' }, null);
    expect(text()).not.toMatch(/\d+ %/);
  });
});

describe('intersection card', () => {
  it('leads with the street names and says a traffic signal controls it; ids are technical', () => {
    const { text } = mount({ kind: 'junction', id: 'j1' }, EDGE_METRICS, 'en-US', {}, INDEX);
    expect(text()).toContain('Selected intersection');
    expect(summaryText()).toContain('Avenida Revolución and Calle Primera');
    expect(summaryText()).toContain('Controlled by a traffic signal.');
    expect(summaryText()).toContain('Connected road segments (2)');
    // A footway is not a drivable road segment and is not listed.
    expect(text()).not.toContain('footway');
    // Raw ids only inside "Technical details".
    expect(summaryText()).not.toContain('tls-1');
    expect(summaryText()).not.toContain('j1');
    expect(within(technical()).getByText('tls-1').getAttribute('title')).toBe('tls-1');
    expect(technical().textContent).toContain('e1');
    expect(technical().textContent).toContain('e2');
  });

  it('states "not controlled" only when the data says it is not signalized, and counts unnamed segments', () => {
    const j2 = mount({ kind: 'junction', id: 'j2' }, EDGE_METRICS, 'en-US', {}, INDEX);
    expect(j2.text()).toContain('Not controlled by a traffic signal.');
    expect(summaryText()).toContain('Connected road segments (2) · 1 unnamed road segment');
    cleanup();
    const unknown = mount({ kind: 'junction', id: 'j3' }, EDGE_METRICS, 'en-US', {}, INDEX);
    expect(unknown.text()).not.toContain('Not controlled');
    expect(unknown.text()).not.toContain('Controlled by a traffic signal');
  });
});

describe('traffic signal card', () => {
  it('leads with a human summary and moves the raw ids into Technical details', () => {
    const { text } = mount({ kind: 'signal', id: JOINED_ID });
    expect(text()).toContain('Selected traffic signal');
    const summary = summaryText();
    expect(summary).toContain('Controls 4 intersections');
    expect(summary).toContain('48 signal heads');
    expect(summary).not.toContain('Controlled links');
    const names = within(screen.getByTestId('selection-signal-intersections'))
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(names).toEqual([
      'Avenida Revolución and Calle Primera',
      'Avenida Revolución',
      'Calle Primera',
    ]);
    expect(summary).toContain('1 more without a street name in this run’s data');
    // No raw id and no "Program and phase count" outside the disclosure.
    expect(summary).not.toContain('joinedS_');
    expect(summary).not.toContain('cluster_');
    expect(summary).not.toContain('Program and phase count');
    const details = technical();
    expect(details.open).toBe(false);
    expect(within(details).getByText('Technical details').tagName).toBe('SUMMARY');
    const id = within(details).getByTestId('selection-card-id');
    expect(id.textContent).toBe(JOINED_ID);
    expect(id.getAttribute('title')).toBe(JOINED_ID);
    // Cut with an ellipsis in a monospace face, never wrapping past the card.
    expect(id.className).toContain('truncate');
    expect(id.className).toContain('font-mono');
    expect(within(details).getByText(CLUSTER_ID).className).toContain('truncate');
    expect(details.textContent).toContain('Program and phase count: not in this run’s data.');
  });

  it('uses the singular for one intersection and says only the count when nothing is named', () => {
    mount({ kind: 'signal', id: 'tls-1' });
    expect(summaryText()).toContain('Controls 1 intersection');
    expect(summaryText()).toContain('8 signal heads');
    cleanup();
    const index = buildSelectionIndex(null, [
      { tlsId: 'tls-x', junctionIds: ['a', 'b', 'c'], position: [-117, 32.5], linkCount: null },
    ]);
    mount({ kind: 'signal', id: 'tls-x' }, null, 'en-US', {}, index);
    expect(summaryText()).toContain('Controls 3 intersections');
    expect(screen.queryByTestId('selection-signal-intersections')).toBeNull();
    expect(summaryText()).not.toContain('without a street name');
    expect(summaryText()).not.toContain('signal head');
  });

  it('copies the full id and says so in the live region, or says it could not', async () => {
    const user = userEvent.setup();
    const copyText = vi.fn(() => Promise.resolve());
    mount({ kind: 'signal', id: JOINED_ID }, null, 'en-US', { copyText });
    await user.click(within(technical()).getByText('Technical details'));
    await user.click(screen.getByRole('button', { name: `Copy id ${JOINED_ID}` }));
    expect(copyText).toHaveBeenCalledWith(JOINED_ID);
    expect(live()).toBe('Id copied.');
    cleanup();
    mount({ kind: 'signal', id: 'tls-1' }, null, 'en-US', {
      copyText: () => Promise.reject(new Error('denied')),
    });
    await user.click(within(technical()).getByText('Technical details'));
    await user.click(screen.getByRole('button', { name: 'Copy id tls-1' }));
    expect(live()).toBe('The id could not be copied.');
  });
});

describe('docking, expanding and closing from the keyboard', () => {
  const toggle = (): HTMLElement => screen.getByTestId('selection-card-toggle');

  it('collapses to a one-line chip with title and kind, keeps focus, and announces it', async () => {
    const user = userEvent.setup();
    mount({ kind: 'signal', id: JOINED_ID });
    const collapse = screen.getByRole('button', { name: 'Collapse the selection details' });
    expect(collapse.getAttribute('aria-expanded')).toBe('true');
    collapse.focus();
    await user.keyboard('{Enter}');
    expect(card().dataset['docked']).toBe('true');
    expect(card().textContent).toBe('Traffic signal · 4 intersections');
    expect(screen.queryByTestId('selection-card-body')).toBeNull();
    expect(document.activeElement).toBe(toggle());
    expect(toggle().getAttribute('aria-label')).toBe('Expand the selection details');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(live()).toBe('Selection details collapsed.');
    await user.keyboard(' ');
    expect(card().dataset['docked']).toBe('false');
    expect(document.activeElement).toBe(toggle());
    expect(live()).toBe('Selection details expanded.');
  });

  it('stays docked while other items are selected, and shows the new one', async () => {
    const user = userEvent.setup();
    const { controller } = mount({ kind: 'signal', id: JOINED_ID });
    toggle().focus();
    await user.keyboard('{Enter}');
    act(() => {
      controller.select({ kind: 'edge', id: 'e1' }, false);
    });
    expect(card().dataset['docked']).toBe('true');
    expect(card().textContent).toBe('Road segment · Avenida Revolución');
    // The selection announcement takes over the live region again.
    expect(live()).toBe('Selected road segment: Avenida Revolución.');
    act(() => {
      controller.select({ kind: 'junction', id: 'j1' }, false);
    });
    expect(card().textContent).toBe('Intersection · Avenida Revolución and Calle Primera');
    act(() => {
      controller.clear();
    });
    expect(screen.queryByTestId('selection-info-card')).toBeNull();
    act(() => {
      controller.select({ kind: 'edge', id: 'e3' }, false);
    });
    expect(card().dataset['docked']).toBe('true');
    // An unnamed road segment is summed up by its drawn length.
    expect(card().textContent).toMatch(/^Road segment · \d+ m$/);
  });

  it('draws the docked chip in the dock slot and moves focus to it', async () => {
    const user = userEvent.setup();
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    mount({ kind: 'edge', id: 'e1' }, EDGE_METRICS, 'en-US', { dockSlot: slot });
    toggle().focus();
    await user.keyboard('{Enter}');
    expect(slot.contains(card())).toBe(true);
    expect(document.activeElement).toBe(toggle());
    expect(slot.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Enter}');
    expect(slot.childElementCount).toBe(0);
    expect(document.activeElement).toBe(toggle());
    slot.remove();
  });

  it('Close clears the selection, announces it and hands focus back', async () => {
    const user = userEvent.setup();
    const onClosed = vi.fn();
    const { controller } = mount({ kind: 'junction', id: 'j1' }, EDGE_METRICS, 'en-US', {
      onClosed,
    });
    const close = screen.getByRole('button', { name: 'Close and clear the selection' });
    close.focus();
    await user.keyboard('{Enter}');
    expect(controller.snapshot().active).toBeNull();
    expect(screen.queryByTestId('selection-info-card')).toBeNull();
    expect(live()).toBe('Selection cleared.');
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('Escape inside the card or the docked chip clears the selection, like Escape on the map', async () => {
    const user = userEvent.setup();
    const onClosed = vi.fn();
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    const { controller } = mount({ kind: 'edge', id: 'e1' }, EDGE_METRICS, 'en-US', { onClosed });
    toggle().focus();
    await user.keyboard('{Escape}');
    expect(controller.snapshot().active).toBeNull();
    expect(onClosed).toHaveBeenCalledTimes(1);
    // The card handled it: the key does not also reach the camera's Escape.
    expect(outer).not.toHaveBeenCalled();
    act(() => {
      controller.select({ kind: 'edge', id: 'e1' }, false);
    });
    toggle().focus();
    await user.keyboard('{Enter}');
    expect(card().dataset['docked']).toBe('true');
    await user.keyboard('{Escape}');
    expect(controller.snapshot().active).toBeNull();
    expect(onClosed).toHaveBeenCalledTimes(2);
    document.removeEventListener('keydown', outer);
  });
});

describe('Spanish', () => {
  it('uses tramo de calle, intersección and semáforo, with Spanish lists and plurals', async () => {
    expect(mount({ kind: 'edge', id: 'e1' }, EDGE_METRICS, 'es-MX').text()).toContain(
      'Tramo de calle seleccionado',
    );
    cleanup();
    const j = mount({ kind: 'junction', id: 'j1' }, EDGE_METRICS, 'es-MX');
    expect(j.text()).toContain('Intersección seleccionada');
    expect(j.text()).toContain('Avenida Revolución y Calle Primera');
    expect(j.text()).toContain('Controlada por un semáforo.');
    cleanup();
    const s = mount({ kind: 'signal', id: JOINED_ID }, EDGE_METRICS, 'es-MX');
    expect(s.text()).toContain('Semáforo seleccionado');
    expect(s.text()).toContain('Controla 4 intersecciones');
    expect(s.text()).toContain('48 cabezas de semáforo');
    expect(s.text()).toContain('Detalles técnicos');
    const user = userEvent.setup();
    screen.getByRole('button', { name: 'Contraer los detalles de la selección' }).focus();
    await user.keyboard('{Enter}');
    expect(card().textContent).toBe('Semáforo · 4 intersecciones');
    expect(live()).toBe('Detalles de la selección contraídos.');
    expect(screen.getByRole('button', { name: 'Cerrar y borrar la selección' })).toBeTruthy();
  });
});

describe('describeItem, streetNamesAt and congestionOf', () => {
  it('returns null for nothing selected or an id the index lacks', () => {
    expect(describeItem(INDEX, null, null)).toBeNull();
    expect(describeItem(INDEX, { kind: 'edge', id: 'nope' }, null)).toBeNull();
  });

  it('names an intersection from its drivable road segments only, once each', () => {
    expect(streetNamesAt(INDEX, 'j1')).toEqual(['Avenida Revolución', 'Calle Primera']);
    expect(streetNamesAt(INDEX, 'j2')).toEqual(['Avenida Revolución']);
    expect(streetNamesAt(INDEX, 'unknown')).toEqual([]);
    const signal = describeItem(JOINED_INDEX, { kind: 'signal', id: JOINED_ID }, null);
    expect(signal).toMatchObject({
      kind: 'signal',
      linkCount: 48,
      intersections: [
        { id: CLUSTER_ID, streetNames: [] },
        { id: 'j1', streetNames: ['Avenida Revolución', 'Calle Primera'] },
        { id: 'j2', streetNames: ['Avenida Revolución'] },
        { id: 'j3', streetNames: ['Calle Primera'] },
      ],
    });
  });

  it('classes with the same ramp the congestion layer draws', () => {
    const at = (occupancyPercent: number) =>
      congestionOf('e1', {
        networkRevisionId: 'net-1',
        runId: 'run-1',
        items: [{ edgeId: 'e1', meanSpeedMps: 1, meanWaitingTimeSeconds: 1, occupancyPercent }],
      } as never);
    expect(at(0)).toMatchObject({ levelId: 'free' });
    expect(at(2)).toMatchObject({ levelId: 'moderate' });
    expect(at(10)).toMatchObject({ levelId: 'heavy' });
    expect(at(25)).toMatchObject({ levelId: 'congested' });
  });
});
