// NetworkViewPanel (Requirement 26): says what the map shows. With the SUMO geometry it gives the
// counts, the legend in words and the switch for closed and non-vehicle lanes; without it, the
// visible note that the view is simplified. Text only, so the map stays supplementary.
import { useEffect, useId, type ReactElement } from 'react';
import { Banner } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { setAuxLanesVisible, useAuxLanesVisible } from '../map/lane-visibility';
import { useEditorState } from '../session/store';
import { MUTED_TEXT, PANEL_HEADING, PANEL_SECTION } from '../styles';

export function NetworkViewPanel(): ReactElement | null {
  const t = useEditorT();
  const area = useEditorState().area;
  const showAux = useAuxLanesVisible();
  const id = useId();
  // The switch is a view setting of one session: leaving the editor puts the default back.
  useEffect(
    () => () => {
      setAuxLanesVisible(false);
    },
    [],
  );
  if (area === null) return null;
  const geometry = area.geometry ?? null;
  if (geometry === null) {
    return <Banner>{t('editor.network.simplifiedNote')}</Banner>;
  }
  return (
    <section className={PANEL_SECTION} aria-labelledby={`${id}-h`}>
      <h3 className={PANEL_HEADING} id={`${id}-h`}>
        {t('editor.network.heading')}
      </h3>
      <p className={MUTED_TEXT}>
        {t('editor.network.summary', {
          lanes: String(geometry.counts.lanes),
          junctions: String(geometry.counts.junctions),
          connections: String(geometry.counts.connections),
        })}
      </p>
      <p className={MUTED_TEXT}>{t('editor.network.legend')}</p>
      <label className="flex items-center gap-2 text-sm text-on-surface">
        <input
          type="checkbox"
          checked={showAux}
          onChange={(event) => {
            setAuxLanesVisible(event.target.checked);
          }}
        />
        {t('editor.network.showAuxLanes')}
      </label>
    </section>
  );
}
