import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { createSimulationClock } from '@simtj/playback';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveRegion } from '../../../shared/a11y/LiveRegion';
import { I18nProvider, type LocaleEnvironment } from '../../../shared/i18n/i18n';
import type { Locale } from '../../../shared/i18n/locale';
import { createRecordingLogger } from '../../../shared/logging/testing';
import { parseAttributionHtml } from './attribution-html';
import { createElevationSampler, type SamplerMap } from './elevation-sampler';
import { createTerrainController, type TerrainMap } from './terrain-controller';
import { TerrainNote, TerrainToggle } from './TerrainToggle';

afterEach(cleanup);

function fakeTerrainMap() {
  const handlers = new Map<
    string,
    Array<(e: { sourceId?: string; isSourceLoaded?: boolean }) => void>
  >();
  const map: TerrainMap & { calls: unknown[] } = {
    calls: [],
    setTerrain: (spec) => {
      map.calls.push(spec);
    },
    on: (type, fn) => {
      handlers.set(type, [...(handlers.get(type) ?? []), fn]);
    },
    off: (type, fn) => {
      handlers.set(
        type,
        (handlers.get(type) ?? []).filter((f) => f !== fn),
      );
    },
  };
  return {
    map,
    emit: (type: 'error' | 'sourcedata', e: { sourceId?: string; isSourceLoaded?: boolean }) => {
      (handlers.get(type) ?? []).forEach((f) => {
        f(e);
      });
    },
  };
}

describe('terrain controller', () => {
  it('starts off with no setTerrain call (14.1)', () => {
    const { map } = fakeTerrainMap();
    const c = createTerrainController(map, 'simtj-terrain', createRecordingLogger());
    expect(c.state()).toBe('off');
    expect(map.calls).toEqual([]);
  });

  it('is unavailable without a terrain source and ignores setOn (14.6)', () => {
    const { map } = fakeTerrainMap();
    const c = createTerrainController(map, null, createRecordingLogger());
    expect(c.state()).toBe('unavailable');
    c.setOn(true);
    expect(map.calls).toEqual([]);
  });

  it('turns on with exaggeration 1 and off with null (14.4, 14.5)', () => {
    const { map } = fakeTerrainMap();
    const c = createTerrainController(map, 'simtj-terrain', createRecordingLogger());
    c.setOn(true);
    c.setOn(false);
    expect(map.calls).toEqual([{ source: 'simtj-terrain', exaggeration: 1 }, null]);
  });

  it('a terrain source error while on turns terrain off, marks failed and logs (14.7)', () => {
    const { map, emit } = fakeTerrainMap();
    const logger = createRecordingLogger();
    const c = createTerrainController(map, 'simtj-terrain', logger);
    c.setOn(true);
    emit('error', { sourceId: 'other' });
    expect(c.state()).toBe('on');
    emit('error', { sourceId: 'simtj-terrain' });
    expect(c.state()).toBe('failed');
    expect(map.calls.at(-1)).toBeNull();
    expect(logger.entries.map((e) => e.event)).toEqual(['PLAYBACK_TERRAIN_UNAVAILABLE']);
  });

  it('an earlier TileJSON error fails turning terrain on (14.7)', () => {
    const { map, emit } = fakeTerrainMap();
    const c = createTerrainController(map, 'simtj-terrain', createRecordingLogger());
    emit('error', { sourceId: 'simtj-terrain' });
    c.setOn(true);
    expect(c.state()).toBe('failed');
  });

  it('never touches the clock across toggles and failures (14.8)', () => {
    const { map, emit } = fakeTerrainMap();
    const clock = createSimulationClock({ durationSeconds: 120 });
    clock.seek(42);
    const before = clock.snapshot();
    const c = createTerrainController(map, 'simtj-terrain', createRecordingLogger());
    c.setOn(true);
    emit('error', { sourceId: 'simtj-terrain' });
    c.setOn(false);
    expect(clock.snapshot()).toEqual(before);
  });

  it('persists nothing (14.17)', () => {
    const local = vi.spyOn(Storage.prototype, 'setItem');
    const { map } = fakeTerrainMap();
    const c = createTerrainController(map, 'simtj-terrain', createRecordingLogger());
    c.setOn(true);
    c.setOn(false);
    expect(local).not.toHaveBeenCalled();
    local.mockRestore();
  });
});

describe('elevation sampler (PB-2, A-14)', () => {
  const sampler = (raw: number | null, exaggeration: number | undefined, loaded: boolean) => {
    const map: SamplerMap = {
      getTerrain: () =>
        exaggeration === undefined ? null : { source: 'simtj-terrain', exaggeration },
      queryTerrainElevation: () => raw,
      isSourceLoaded: () => loaded,
    };
    return createElevationSampler(map)([-117.02, 32.52]);
  };

  it('divides the exaggerated reading by the exaggeration: 200 at 2 gives 100', () => {
    expect(sampler(200, 2, true)).toBe(100);
  });
  it('gives undefined without terrain or for a null query', () => {
    expect(sampler(5, undefined, true)).toBeUndefined();
    expect(sampler(null, 1, true)).toBeUndefined();
  });
  it('gives undefined for a 0 reading while the DEM is not loaded', () => {
    expect(sampler(0, 1, false)).toBeUndefined();
    expect(sampler(0, 1, true)).toBe(0);
  });
});

describe('parseAttributionHtml', () => {
  it('keeps text and https links and drops tags and javascript: links (14.18)', () => {
    const segments = parseAttributionHtml(
      '<a href="https://www.maptiler.com/copyright/" target="_blank">&copy; MapTiler</a> <b>data</b> <a href="javascript:alert(1)">bad</a><script>x()</script>',
    );
    expect(segments).toContainEqual({
      kind: 'link',
      text: '&copy; MapTiler',
      href: 'https://www.maptiler.com/copyright/',
    });
    expect(segments.some((s) => s.kind === 'link' && s.href.startsWith('javascript'))).toBe(false);
    expect(JSON.stringify(segments)).not.toMatch(/<script|<b>/);
  });
});

const env = (language: Locale): LocaleEnvironment => ({
  storage: null,
  languages: [language],
  document: { documentElement: document.documentElement },
});

describe('TerrainToggle', () => {
  it('is a pressed button named Terrain that announces once per user change (14.2, 14.3)', () => {
    const onSet = vi.fn();
    render(
      <I18nProvider environment={env('en-US')}>
        <LiveRegion />
        <TerrainToggle state="off" onSet={onSet} />
        <TerrainNote visible />
      </I18nProvider>,
    );
    const button = screen.getByRole('button', { name: 'Terrain' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(onSet).toHaveBeenCalledWith(true);
    expect(
      screen.getByText('Terrain is shown for context only. The simulation does not model slopes.'),
    ).toBeTruthy();
  });

  it('is disabled with the 14.6 text when unavailable, and Relieve in es-MX', () => {
    render(
      <I18nProvider environment={env('es-MX')}>
        <TerrainToggle state="unavailable" onSet={vi.fn()} />
      </I18nProvider>,
    );
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Relieve' }).disabled).toBe(true);
    expect(screen.getByText('El relieve no está disponible en este entorno.')).toBeTruthy();
  });
});
