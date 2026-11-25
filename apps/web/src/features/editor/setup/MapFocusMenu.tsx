// Layers menu override of Map_Focus (scenario-setup-ux R9.6): the user can show or hide the places,
// the entrances and exits and the trip lines whatever the open step focuses. The choice lasts for the
// session; "Follow the current step" puts the per-step focus back.
import { useId, type ReactElement } from 'react';
import { buttonClass } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { layerOpacity, type FocusLayer } from '../map/map-focus';
import { useEditorState } from '../session/store';
import { BODY_TEXT, MUTED_TEXT, PANEL_SECTION, PANEL_SUBHEADING } from '../styles';
import { useSetupFocus } from './focus/setup-focus';
const LAYERS = [
  ['zones', 'editor.setup.focus.places'],
  ['gateways', 'editor.setup.focus.entrances'],
  ['desireLines', 'editor.setup.focus.trips'],
] as const satisfies ReadonlyArray<readonly [FocusLayer, string]>;
export function MapFocusMenu(): ReactElement | null {
  const t = useEditorT();
  const mode = useEditorState().mode;
  const { openStep, overrides, setOverride, clearOverrides } = useSetupFocus();
  const id = useId();
  if (mode !== 'area' || openStep === null) return null;
  const overridden = Object.keys(overrides).length > 0;
  return (
    <section className={PANEL_SECTION} aria-labelledby={`${id}-h`}>
      <h4 className={PANEL_SUBHEADING} id={`${id}-h`}>
        {t('editor.setup.focus.heading')}
      </h4>
      <p className={MUTED_TEXT}>{t('editor.setup.focus.note')}</p>
      {LAYERS.map(([layer, key]) => (
        <label key={layer} className="flex items-center gap-2 text-sm text-on-surface">
          <input
            type="checkbox"
            checked={layerOpacity(openStep, layer, overrides) > 0}
            onChange={(e) => {
              setOverride(layer, e.target.checked ? 'on' : 'off');
            }}
          />
          {t(key)}
        </label>
      ))}
      {overridden ? (
        <div>
          <button type="button" className={buttonClass()} onClick={clearOverrides}>
            {t('editor.setup.focus.follow')}
          </button>
        </div>
      ) : (
        <p className={BODY_TEXT}>{t('editor.setup.focus.following')}</p>
      )}
    </section>
  );
}
