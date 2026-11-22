// Zone_Drawing_Tool (Requirements 20.2 to 20.19). Rendered only with `zones.draw` (Admin, 20.2).
// "Draw zone" adds one vertex per map click and closes the polygon with Enter or "Finish zone"
// (20.4); drawing stays on the map. Everything about a place that already exists (rename, type,
// delete, entrance and exit roads, corner coordinates as text, which is the keyboard path to the
// vertices) is in the Places dialog (`PlacesDialog`); this card keeps the drawing controls, the
// unsaved note, "Save places" and the failed-save report.
import { BODY_TEXT, PANEL_HEADING } from '../styles';
import { useId, type ReactElement } from 'react';
import { buttonClass } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { zoneSaveBlock } from '../session/reduce-aux';
import { zoneDraftDirty } from '../session/editor-state';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { ZoneSaveFailure } from './ZoneSaveFailure';

export function ZoneDrawingTool(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const reasonId = useId();
  const zones = state.zones;
  const area = state.area;
  if (!availability['zones.draw'] || state.load.kind !== 'ready' || area === null) return null;
  if (zones.kind !== 'ready' && zones.kind !== 'none') return null;
  if (zones.networkMismatch) return null;

  const saving = zones.save.kind === 'inFlight';
  const draft = zones.draft;
  const block = zoneSaveBlock(draft);
  const dirty = zoneDraftDirty(state);

  return (
    <section
      aria-labelledby="ed-zone-tool-h"
      onKeyDown={(e) => {
        if (zones.drawing && e.key === 'Enter' && !(e.target instanceof HTMLInputElement)) {
          e.preventDefault();
          dispatch({ type: 'zoneDrawFinished' });
        }
      }}
    >
      <h3 className={PANEL_HEADING} id="ed-zone-tool-h">
        {t('editor.zones.tool.heading')}
      </h3>
      {dirty ? <p className={BODY_TEXT}>{t('editor.zones.unsaved')}</p> : null}
      <button
        type="button"
        className={buttonClass()}
        aria-pressed={zones.drawing}
        data-setup-field="addPlace"
        disabled={saving}
        onClick={() => {
          dispatch({ type: 'zoneDrawToggled' });
        }}
      >
        {zones.drawing ? t('editor.zones.tool.cancelDraw') : t('editor.zones.draw')}
      </button>
      {zones.drawing ? (
        <div>
          <p className={BODY_TEXT}>{t('editor.zones.tool.drawing')}</p>
          <p role="status" className={BODY_TEXT}>
            {t('editor.zones.tool.pending', { count: String(zones.pending.length) })}
          </p>
          <button
            type="button"
            className={buttonClass()}
            onClick={() => {
              dispatch({ type: 'zoneDrawFinished' });
            }}
          >
            {t('editor.zones.tool.finish')}
          </button>
        </div>
      ) : null}
      {availability['zones.save'] ? (
        <div>
          <button
            type="button"
            className={buttonClass()}
            disabled={saving || block !== null || !dirty}
            aria-describedby={block !== null ? reasonId : undefined}
            onClick={() => {
              dispatch({ type: 'zoneSaveRequested' });
            }}
          >
            {t('editor.zones.save')}
          </button>
          {block === null ? null : (
            <span id={reasonId}>
              {' '}
              {t(block === 'noZones' ? 'editor.zones.noZones' : 'editor.zones.nameRequired')}
            </span>
          )}
          {saving ? (
            <p role="status" className={BODY_TEXT}>
              {t('editor.zones.tool.saving')}
            </p>
          ) : null}
        </div>
      ) : null}
      <ZoneSaveFailure />
    </section>
  );
}
