// Traffic_Input_Editor (Requirements 21.3 to 21.7), in the Advanced section. It is the same
// entrances and exits summary and dialog as Setup step 3: per entrance or exit road of a place
// outside the area, "Enter", "Leave", "Both" or "Not used", sent as `trafficInputSet`. Other roles
// see the state as text in the dialog and the read-only note; no control exists in their DOM (21.7).
import { BODY_TEXT, PANEL_SECTION, PANEL_SUBHEADING } from '../styles';
import type { ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { useEditorState } from '../session/store';
import { EntrancesCard } from '../setup/entrances/EntrancesCard';

export function TrafficInputEditor(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const zoneSet = state.zones.networkMismatch ? null : state.zones.zoneSet;
  if (zoneSet === null || state.demand.draft === null) return null;
  const anyGateway = zoneSet.features.some(
    (zone) => zone.properties.kind === 'SURROUNDING' && zone.properties.gatewayEdgeIds.length > 0,
  );
  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-traffic-input-h">
      <h4 className={PANEL_SUBHEADING} id="ed-traffic-input-h">
        {t('editor.trafficInput.heading')}
      </h4>
      {anyGateway ? null : <p className={BODY_TEXT}>{t('editor.trafficInput.none')}</p>}
      <EntrancesCard />
    </section>
  );
}
