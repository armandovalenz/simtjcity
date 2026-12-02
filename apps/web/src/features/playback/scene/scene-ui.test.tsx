// Scene controls, notes, legend and summary in both locales (task 9.5, Requirements 3.3, 9.5, 10.2,
// 10.3, 11.6, 11.7, 13.2 to 13.6, 16.2, 17.1 to 17.4).
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  buildLegend,
  buildSceneSummary,
  groupVehicles,
  type SceneSummaryScene,
} from '@simtj/playback';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { SceneSummary } from '../summary/SceneSummary';
import esMX from '../../../shared/i18n/es-MX.json';
import { DEFAULT_SWITCHES, SceneControls } from './SceneControls';
import { SceneNotes, type SceneNotesModel } from './SceneNotes';
import { VehicleClassLegend } from './VehicleClassLegend';

afterEach(cleanup);

function renderIn(locale: Locale, ui: ReactElement) {
  return render(
    <I18nProvider
      environment={{
        storage: null,
        languages: [locale],
        document: { documentElement: document.documentElement },
      }}
    >
      <MemoryRouter>{ui}</MemoryRouter>
    </I18nProvider>,
  );
}

const quiet: SceneNotesModel = {
  fallback: false,
  geometryInvalid: false,
  failed: null,
  roadsUnavailable: false,
  signalsUnavailable: false,
  signalFailure: null,
  signalsLoading: false,
  correlationId: '50a4ef84-8744-584e-95cf-f1a044695e5d',
};

describe('SceneControls', () => {
  it('has five labeled switches, on by default, reachable by keyboard (17.2)', () => {
    const onChange = vi.fn();
    renderIn('en-US', <SceneControls switches={DEFAULT_SWITCHES} onChange={onChange} />);
    const switches = screen.getAllByRole('switch');
    expect(switches.map((s) => (s as HTMLInputElement).checked)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(screen.getByRole('switch', { name: 'Buildings' })).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Bridges and overpasses' })).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Lanes and markings' })).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Direction arrows' })).toBeTruthy();
    const signals = screen.getByRole('switch', { name: 'Traffic signals' });
    signals.focus();
    expect(document.activeElement).toBe(signals);
    fireEvent.click(signals);
    expect(onChange).toHaveBeenCalledWith('signals', false);
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('switch', { name: 'Buildings' }));
    expect(onChange).toHaveBeenLastCalledWith('buildings', false);
    fireEvent.click(screen.getByRole('switch', { name: 'Bridges and overpasses' }));
    expect(onChange).toHaveBeenLastCalledWith('bridges', false);
  });
  it('lists only the requested switches', () => {
    renderIn(
      'en-US',
      <SceneControls switches={DEFAULT_SWITCHES} only={['buildings']} onChange={vi.fn()} />,
    );
    expect(
      screen
        .getAllByRole('switch')
        .map((s) => s.getAttribute('aria-label') ?? s.parentElement?.textContent),
    ).toEqual(['Buildings']);
  });

  it('labels the switches in es-MX and disables one with nothing to show', () => {
    renderIn(
      'es-MX',
      <SceneControls switches={DEFAULT_SWITCHES} disabled={{ signals: true }} onChange={vi.fn()} />,
    );
    expect(screen.getByRole('switch', { name: 'Carriles y marcas' })).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Edificios' })).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Puentes y pasos elevados' })).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('switch', { name: 'Semáforos' }).disabled).toBe(true);
  });
});

describe('SceneNotes', () => {
  it('renders nothing when there is nothing to say', () => {
    const { container } = renderIn('en-US', <SceneNotes model={quiet} />);
    expect(container.querySelector('ul')).toBeNull();
  });

  it.each([
    [
      'en-US',
      'fallback',
      'Simplified view: this network revision does not include the SUMO geometry',
    ],
    [
      'es-MX',
      'fallback',
      'Vista simplificada: esta revisión de red no incluye la geometría de SUMO',
    ],
    ['en-US', 'signalsUnavailable', 'Signal states are not available for this run.'],
    [
      'es-MX',
      'signalsUnavailable',
      'Los estados de los semáforos no están disponibles para esta corrida.',
    ],
    ['en-US', 'signalsLoading', 'Loading signal states'],
    ['es-MX', 'signalsLoading', 'Cargando estados de semáforos'],
    ['en-US', 'roadsUnavailable', 'The road network could not be loaded.'],
    ['en-US', 'geometryInvalid', 'The network data is invalid.'],
  ] as const)('%s shows the %s note', (locale, flag, text) => {
    renderIn(locale, <SceneNotes model={{ ...quiet, [flag]: true }} />);
    expect(screen.getByText(text, { exact: false })).toBeTruthy();
  });

  it('shows a signal verification failure and an invalid signal chunk with the reference (8.3, 8.4)', () => {
    renderIn('en-US', <SceneNotes model={{ ...quiet, signalFailure: 'checksum' }} />);
    expect(screen.getByText(/Signal data failed verification\./)).toBeTruthy();
    expect(screen.getByText(/50a4ef84-8744-584e-95cf-f1a044695e5d/)).toBeTruthy();
    cleanup();
    renderIn('es-MX', <SceneNotes model={{ ...quiet, signalFailure: 'invalid' }} />);
    expect(screen.getByText(/Los datos de semáforos no son válidos\./)).toBeTruthy();
  });
});

const groups = groupVehicles([
  { vehicleType: 'passenger' },
  { vehicleType: 'passenger' },
  { vehicleType: 'motorcycle' },
  { vehicleType: 'truck' },
]);

describe('VehicleClassLegend', () => {
  it('lists only the present types with their counts, as a labeled list (11.6, 11.7, 17.5)', () => {
    renderIn(
      'en-US',
      <VehicleClassLegend
        rows={buildLegend(groups)}
        transit="none"
        editorHref="/projects/p/editor"
      />,
    );
    const region = screen.getByRole('region', { name: 'Vehicles' });
    const items = within(region)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(items).toEqual(['Car: 2', 'Motorcycle: 1', 'Truck: 1']);
    expect(within(region).queryByText(/Transit bus/)).toBeNull();
    expect(within(region).queryByText(/transit lines/i)).toBeNull();
  });

  it.each([
    ['en-US', 'noTransitLines', 'There are no transit lines in this scenario.'],
    ['es-MX', 'noTransitLines', 'No hay líneas de transporte en este escenario'],
    ['en-US', 'transitUndetermined', 'Transit lines could not be determined for this run.'],
    [
      'en-US',
      'transitNoBusRan',
      'This scenario has transit lines, but no bus ran in the simulated window.',
    ],
  ] as const)('%s shows the %s message (13.2 to 13.4)', (locale, transit, text) => {
    renderIn(
      locale,
      <VehicleClassLegend rows={[]} transit={transit} editorHref="/projects/p/editor" />,
    );
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('shows the Transit_Hint with an editor link only with the No_Transit_Note (13.2, 13.5)', () => {
    renderIn(
      'en-US',
      <VehicleClassLegend
        rows={[]}
        transit="noTransitLines"
        editorHref="/projects/p/editor?scenarioId=scn-a"
      />,
    );
    expect(screen.getByText(/choose the New bus route tool/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the editor' }).getAttribute('href')).toBe(
      '/projects/p/editor?scenarioId=scn-a',
    );
    cleanup();
    renderIn('en-US', <VehicleClassLegend rows={[]} transit="transitNoBusRan" editorHref="/e" />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText(/There are no transit lines/)).toBeNull();
  });

  it('the es-MX No_Transit_Note equals the approved text (17.4)', () => {
    expect((esMX.playback as Record<string, string>)['scene.noTransit']).toBe(
      'No hay líneas de transporte en este escenario',
    );
  });
});

const baseSummary = {
  groups,
  totalCount: 4,
  timeSeconds: 0,
  durationSeconds: 60,
  mode: 'REPLAY' as const,
  selected: null,
  terrainOn: false,
};
const scene = (over: Partial<SceneSummaryScene> = {}): SceneSummaryScene => ({
  mode: 'STATES',
  lanes: 40,
  junctions: 12,
  signalizedJunctions: 3,
  signalCounts: { red: 4, yellow: 1, green: 5, off: 0, unknown: 2 },
  transit: 'none',
  ...over,
});

describe('SceneSummary scene rows (9.5, 10.2, 10.3, 13.6, 16.2, 17.1)', () => {
  it('states lane count, signalized intersections, the signal line and the sentences', () => {
    renderIn(
      'en-US',
      <SceneSummary model={buildSceneSummary({ ...baseSummary, scene: scene() })} />,
    );
    expect(screen.getByText('40 lanes on 12 intersections')).toBeTruthy();
    expect(screen.getByText('3 signalized intersections')).toBeTruthy();
    expect(screen.getByText('Signals: 4 red, 1 yellow, 5 green, 0 off, 2 unknown')).toBeTruthy();
    expect(
      screen.getByText('Signal heads are drawn at the stop line of each controlled lane.'),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Simulated vehicles and signals over synthetic demand, not observed traffic.',
      ),
    ).toBeTruthy();
  });

  it('in Poles_Only_Mode shows the unavailable line and no counts', () => {
    renderIn(
      'en-US',
      <SceneSummary
        model={buildSceneSummary({
          ...baseSummary,
          scene: scene({ mode: 'POLES_ONLY', signalCounts: null }),
        })}
      />,
    );
    expect(screen.getByText('Signal states are not available for this run.')).toBeTruthy();
    expect(screen.queryByText(/Signals: /)).toBeNull();
  });

  it('with no traffic signals says so and draws no head sentence', () => {
    renderIn(
      'es-MX',
      <SceneSummary
        model={buildSceneSummary({
          ...baseSummary,
          scene: scene({ mode: 'NO_SIGNALS', signalCounts: null }),
        })}
      />,
    );
    expect(screen.getByText('Esta red no tiene semáforos.')).toBeTruthy();
    expect(screen.queryByText(/se dibujan en la línea de alto/)).toBeNull();
  });

  it('with the fallback (ABSENT) shows no lane or signal lines but still the simulated sentence', () => {
    renderIn(
      'en-US',
      <SceneSummary
        model={buildSceneSummary({
          ...baseSummary,
          scene: scene({ mode: 'ABSENT', signalCounts: null }),
        })}
      />,
    );
    expect(screen.queryByText(/lanes on/)).toBeNull();
    expect(screen.getByText(/Simulated vehicles and signals/)).toBeTruthy();
  });

  it('includes the No_Transit_Note exactly when the legend shows it (13.6)', () => {
    renderIn(
      'es-MX',
      <SceneSummary
        model={buildSceneSummary({ ...baseSummary, scene: scene({ transit: 'noTransitLines' }) })}
      />,
    );
    expect(screen.getByText('No hay líneas de transporte en este escenario')).toBeTruthy();
    cleanup();
    renderIn(
      'es-MX',
      <SceneSummary
        model={buildSceneSummary({ ...baseSummary, scene: scene({ transit: 'transitNoBusRan' }) })}
      />,
    );
    expect(screen.queryByText('No hay líneas de transporte en este escenario')).toBeNull();
  });

  it('is unchanged without scene facts', () => {
    renderIn('en-US', <SceneSummary model={buildSceneSummary(baseSummary)} />);
    expect(screen.queryByText(/lanes on/)).toBeNull();
    expect(screen.queryByText(/Simulated vehicles and signals over/)).toBeNull();
  });
});
