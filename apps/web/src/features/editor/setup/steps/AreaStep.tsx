// Step 1, Area (scenario-setup-ux R1): in Area_Mode the study area is already open and READY, so the
// step reports it in words. Preparing a new area stays in the area picker.
import type { ReactElement } from 'react';
import { useEditorT } from '../../i18n/editor-messages';
import { statusKey } from '../../study-area/area-status';
import { useEditorState } from '../../session/store';
import { BODY_TEXT } from '../../styles';
import { TechnicalDetails } from '../TechnicalDetails';
export function AreaStep(): ReactElement {
  const t = useEditorT();
  const area = useEditorState().area?.area ?? null;
  const key = area === null ? null : statusKey(area.status);
  return (
    <>
      <p className={BODY_TEXT}>{t('editor.setup.area.lead')}</p>
      {area === null ? null : (
        <>
          <p className={BODY_TEXT}>{t('editor.setup.area.name', { name: area.name })}</p>
          <p className={BODY_TEXT} data-setup-field="box">
            {t('editor.setup.area.status', { status: key === null ? area.status : t(key) })}
          </p>
          <TechnicalDetails>
            <span>{t('editor.setup.technical.areaId', { areaId: area.areaId })}</span>
            <span>
              {t('editor.setup.technical.networkRevision', {
                id: area.networkRevisionId ?? '',
              })}
            </span>
          </TechnicalDetails>
        </>
      )}
    </>
  );
}
