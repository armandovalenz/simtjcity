// Step 2, Places (scenario-setup-ux R4): a thin view over the existing Zone_List and
// Zone_Drawing_Tool, with the plain lead sentence. Drawing, naming, linking and saving are those
// components' events and permissions (`zones.*`); nothing here edits a zone.
import type { ReactElement } from 'react';
import { useEditorT } from '../../i18n/editor-messages';
import { useEditorState } from '../../session/store';
import { BODY_TEXT } from '../../styles';
import { ZoneDrawingTool } from '../../zones/ZoneDrawingTool';
import { ZoneList } from '../../zones/ZoneList';
import { TechnicalDetails } from '../TechnicalDetails';
export function PlacesStep(): ReactElement {
  const t = useEditorT();
  const zones = useEditorState().zones;
  return (
    <>
      <p className={BODY_TEXT}>{t('editor.setup.places.lead')}</p>
      <ZoneList />
      <ZoneDrawingTool />
      <TechnicalDetails>
        <span>{t('editor.setup.technical.zoneSet', { id: zones.activeId ?? '' })}</span>
      </TechnicalDetails>
    </>
  );
}
