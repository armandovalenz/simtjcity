// Map key and Layers menu (scenario-setup-ux R9.6 to R9.9). One collapsible "Map key", open on the
// first visit and closed afterwards, replaces the two always-visible legends. Nothing in it relies
// on color alone. The short synthetic line is NOT inside the collapsible part: it stays visible
// wherever desire lines show. The Layers menu lets the user override the per-step Map_Focus for the
// session; the override is kept in React state here, not stored.
import { useEffect, useState, type ReactElement } from 'react';
import { useT, type MessageKey } from '../../../shared';
import type { StepId } from './progress/derive-setup-progress';
import {
  FOCUS_LAYERS,
  layerOpacity,
  showsDesireLines,
  type FocusLayer,
  type LayerOverride,
  type LayerOverrides,
} from './focus/map-focus';
import { SUMMARY_STYLE } from './styles';
export const MAP_KEY_SEEN_STORAGE_KEY = 'simtj.editor.mapKey.seen';
const KEY_ITEMS: readonly MessageKey[] = [
  'editor.setup.mapKey.solid',
  'editor.setup.mapKey.dashed',
  'editor.setup.mapKey.shading',
  'editor.setup.mapKey.width',
  'editor.setup.mapKey.arrowheads',
];
const LAYER_KEY: Readonly<Record<FocusLayer, MessageKey>> = {
  network: 'editor.setup.layers.network',
  studyBox: 'editor.setup.layers.studyBox',
  zones: 'editor.setup.layers.zones',
  gateways: 'editor.setup.layers.gateways',
  desireLines: 'editor.setup.layers.desireLines',
};
export interface MapKeyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
function browserStorage(): MapKeyStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
/** True the first time (nothing stored). Storage failures count as "seen" so the key never nags. */
export function isFirstVisit(storage: MapKeyStorage | null): boolean {
  if (storage === null) return false;
  try {
    return storage.getItem(MAP_KEY_SEEN_STORAGE_KEY) === null;
  } catch {
    return false;
  }
}
export function MapKey(props: {
  readonly step: StepId;
  readonly overrides: LayerOverrides;
  readonly onOverride: (layer: FocusLayer, value: LayerOverride | null) => void;
  readonly storage?: MapKeyStorage | null;
}): ReactElement {
  const t = useT();
  const storage = props.storage === undefined ? browserStorage() : props.storage;
  const [open, setOpen] = useState(() => isFirstVisit(storage));
  // The first visit is over once the key has been shown.
  useEffect(() => {
    try {
      storage?.setItem(MAP_KEY_SEEN_STORAGE_KEY, '1');
    } catch {
      // Storage may be blocked; the key simply opens again next time.
    }
  }, [storage]);
  return (
    <div style={{ position: 'absolute', top: 8, right: 8, maxWidth: 280 }}>
      <details>
        <summary style={SUMMARY_STYLE}>{t('editor.setup.layers.title')}</summary>
        <ul>
          {FOCUS_LAYERS.map((layer) => {
            const value = props.overrides[layer] ?? 'auto';
            return (
              <li key={layer}>
                <label>
                  {t(LAYER_KEY[layer])}{' '}
                  <select
                    value={value}
                    onChange={(event) => {
                      const v = event.target.value;
                      props.onOverride(layer, v === 'on' || v === 'off' ? v : null);
                    }}
                  >
                    <option value="auto">{t('editor.setup.layers.auto')}</option>
                    <option value="on">{t('editor.setup.layers.on')}</option>
                    <option value="off">{t('editor.setup.layers.off')}</option>
                  </select>
                </label>
                <span hidden data-opacity={layerOpacity(props.step, layer, props.overrides)} />
              </li>
            );
          })}
        </ul>
      </details>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {open ? t('editor.setup.mapKey.close') : t('editor.setup.mapKey.open')}
      </button>
      {open ? (
        <section aria-label={t('editor.setup.mapKey.title')}>
          <h4>{t('editor.setup.mapKey.title')}</h4>
          <ul>
            {KEY_ITEMS.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
            {showsDesireLines(props.step, props.overrides) ? (
              <li>{t('editor.setup.mapKey.throughTraffic')}</li>
            ) : null}
          </ul>
        </section>
      ) : null}
      {showsDesireLines(props.step, props.overrides) ? (
        <p>{t('editor.setup.mapKey.synthetic')}</p>
      ) : null}
    </div>
  );
}
