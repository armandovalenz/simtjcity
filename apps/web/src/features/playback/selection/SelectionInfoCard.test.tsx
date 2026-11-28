// The info card says only what the replay data carries, and labels congestion as simulated.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { EDGE_METRICS, INDEX } from '../testing/selection-fixtures';
import { createSelectionController } from './selection-controller';
import type { EdgeMetrics } from '../session/edge-metrics';
import type { SelectionItem } from './selection-model';
import { congestionOf, describeItem } from './selection-info';
import { SelectionInfoCard } from './SelectionInfoCard';

afterEach(cleanup);

const env = (language: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [language],
  document: { documentElement: document.documentElement },
});

function mount(
  item: SelectionItem,
  metrics: EdgeMetrics | null = EDGE_METRICS,
  language: Locale = 'en-US',
): string {
  const controller = createSelectionController();
  controller.setIndex(INDEX);
  render(
    <I18nProvider environment={env(language)}>
      <SelectionInfoCard controller={controller} edgeMetrics={metrics} />
    </I18nProvider>,
  );
  act(() => {
    controller.select(item, false);
  });
  return screen.getByTestId('selection-info-card').textContent;
}

describe('road segment card', () => {
  it('shows name, id, lanes, length and the simulated whole-run congestion class', () => {
    const text = mount({ kind: 'edge', id: 'e1' });
    expect(text).toContain('Selected road segment');
    expect(text).toContain('Avenida Revolución');
    expect(text).toContain('Id: e1');
    expect(text).toContain('Lanes: 2');
    expect(text).toContain('Length: 111 m');
    // 12 % mean occupancy is the "Heavy" class of the congestion ramp (10 % and over).
    expect(text).toContain('Whole-run congestion: Heavy (12 % mean occupancy)');
    expect(text).toContain(
      'Simulated whole-run average over synthetic demand, not observed traffic.',
    );
  });

  it('omits the lane line when the data has no lane count, and names an unnamed segment by id', () => {
    const text = mount({ kind: 'edge', id: 'e2' });
    expect(text).not.toContain('Lanes:');
    expect(text).toContain('Whole-run congestion: Free-flowing (0.5 % mean occupancy)');
    cleanup();
    expect(mount({ kind: 'edge', id: 'e3' })).toContain('Unnamed road segment');
  });

  it('says there is no data for a segment without a metrics row, and when the run has none at all', () => {
    expect(mount({ kind: 'edge', id: 'e3' })).toContain(
      'Whole-run congestion: no data for this road segment.',
    );
    cleanup();
    expect(mount({ kind: 'edge', id: 'e1' }, null)).toContain(
      'Whole-run congestion: this run has no per-road-segment metrics.',
    );
  });

  it('never prints a number it was not given', () => {
    const text = mount({ kind: 'edge', id: 'e3' }, null);
    expect(text).not.toMatch(/\d+ %/);
  });
});

describe('intersection card', () => {
  it('lists the connected road segments by street name, with the signal that controls it', () => {
    const text = mount({ kind: 'junction', id: 'j1' });
    expect(text).toContain('Selected intersection');
    expect(text).toContain('Connected road segments (2)');
    expect(text).toContain('Avenida Revolución');
    expect(text).toContain('Calle Primera');
    expect(text).toContain('Traffic signal: tls-1');
    // A footway is not a drivable road segment and is not listed.
    expect(text).not.toContain('footway');
  });

  it('states "not controlled" only when the data says it is not signalized', () => {
    expect(mount({ kind: 'junction', id: 'j2' })).toContain('Not controlled by a traffic signal.');
    cleanup();
    const unknown = mount({ kind: 'junction', id: 'j3' });
    expect(unknown).not.toContain('Not controlled');
    expect(unknown).not.toContain('Traffic signal:');
  });
});

describe('traffic signal card', () => {
  it('shows the id, the controlled intersections and the link count, and says program and phases are not in the data', () => {
    const text = mount({ kind: 'signal', id: 'tls-1' });
    expect(text).toContain('Selected traffic signal');
    expect(text).toContain('Id: tls-1');
    expect(text).toContain('Controls intersections: j1');
    expect(text).toContain('Controlled links with a signal head: 8');
    expect(text).toContain('Program and phase count: not in this run’s data.');
  });
});

describe('Spanish', () => {
  it('uses tramo de calle, intersección and semáforo', () => {
    expect(mount({ kind: 'edge', id: 'e1' }, EDGE_METRICS, 'es-MX')).toContain(
      'Tramo de calle seleccionado',
    );
    cleanup();
    expect(mount({ kind: 'junction', id: 'j1' }, EDGE_METRICS, 'es-MX')).toContain(
      'Intersección seleccionada',
    );
    cleanup();
    expect(mount({ kind: 'signal', id: 'tls-1' }, EDGE_METRICS, 'es-MX')).toContain(
      'Semáforo seleccionado',
    );
  });
});

describe('describeItem and congestionOf', () => {
  it('returns null for nothing selected or an id the index lacks', () => {
    expect(describeItem(INDEX, null, null)).toBeNull();
    expect(describeItem(INDEX, { kind: 'edge', id: 'nope' }, null)).toBeNull();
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
