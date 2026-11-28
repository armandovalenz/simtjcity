// The sidewalk disclosure in the Scene_Summary (Requirements 23.9, 23.28, 23.29).
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SceneSummaryModel } from '@simtj/playback';
import { I18nProvider } from '../../../shared/i18n/i18n';
import type { PedestrianNote } from '../pedestrians/use-pedestrian-session';
import { SceneSummary } from './SceneSummary';
afterEach(cleanup);
const model = (ambient: SceneSummaryModel['ambient']): SceneSummaryModel => ({
  mode: 'REPLAY',
  timeText: '00:00:00',
  durationText: '00:10:00',
  shownCount: 0,
  totalCount: 0,
  perGroup: [],
  selected: null,
  terrainNote: false,
  ambient,
  camera: { mode: 'free' },
  hiddenByRoadGuard: null,
});
const view = (m: SceneSummaryModel, note: PedestrianNote) =>
  render(
    <I18nProvider
      environment={{
        storage: null,
        languages: ['en-US'],
        document: { documentElement: document.documentElement },
      }}
    >
      <SceneSummary model={m} ambientNote={note} />
    </I18nProvider>,
  );
describe('SceneSummary ambient note', () => {
  it('keeps the not-simulated line and adds the note under it', () => {
    view(model({ count: 12 }), 'approximate');
    expect(screen.getByText('Ambient pedestrians, not simulated: 12')).toBeTruthy();
    expect(screen.getByTestId('pedestrian-summary-note').textContent).toBe(
      'Sidewalk positions are approximate.',
    );
  });
  it('shows the fallback disclosure', () => {
    view(model({ count: 3 }), 'noSidewalks');
    expect(screen.getByTestId('pedestrian-summary-note').textContent).toContain(
      'No sidewalk data for this network revision',
    );
  });
  it('shows no note without one, and nothing at all when pedestrians are off', () => {
    view(model({ count: 3 }), null);
    expect(screen.queryByTestId('pedestrian-summary-note')).toBeNull();
    cleanup();
    view(model(null), 'approximate');
    expect(screen.queryByTestId('pedestrian-summary-note')).toBeNull();
  });
});
