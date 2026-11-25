// "Advanced: custom zones and demand" (Requirement 27, D-15). Collapsed by default: the base
// scenario needs none of it. Opens on its own while a zone is being drawn or a draft is unsaved, and
// `revealAdvanced` opens it before focus moves to a control inside (Replace default demand).
import type { ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { zoneDraftDirty } from '../session/editor-state';
import { useEditorState } from '../session/store';
import { BODY_TEXT, PANEL_HEADING } from '../styles';
import { DemandPanel } from '../demand/DemandPanel';
import { TrafficInputEditor } from '../demand/TrafficInputEditor';
import { ReplaceDefaultDemand } from '../demand/DefaultDemandPanel';
import { ZoneDrawingTool } from '../zones/ZoneDrawingTool';
import { ZoneList } from '../zones/ZoneList';
import { ADVANCED_ID } from './advanced-id';

export function AdvancedSection(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  if (state.load.kind !== 'ready') return null;
  // In Area_Mode the zones and the demand draft live in the Setup_Panel steps (Places, Trips), so
  // only a version forces this section open; here it keeps the checkbox form of the entrances.
  const areaMode = state.mode === 'area';
  const forced =
    !areaMode && (state.zones.drawing || zoneDraftDirty(state) || state.demand.draft !== null);
  return (
    <details
      id={ADVANCED_ID}
      // `open` is only ever raised from outside (a draft exists); the user can still toggle it.
      open={forced ? true : undefined}
      className="min-w-0 shrink-0 rounded-lg border border-line bg-raised p-4 shadow-sm"
    >
      <summary className={`${PANEL_HEADING} cursor-pointer`}>
        {t('editor.advanced.heading')}
      </summary>
      <div className="mt-3 flex min-w-0 flex-col gap-4">
        <p className={BODY_TEXT}>{t('editor.advanced.when')}</p>
        <ol className="m-0 flex flex-col gap-1 pl-5 text-sm text-on-surface">
          <li>{t('editor.advanced.step1')}</li>
          <li>{t('editor.advanced.step2')}</li>
          <li>{t('editor.advanced.step3')}</li>
        </ol>
        <ReplaceDefaultDemand />
        {areaMode ? (
          <TrafficInputEditor />
        ) : (
          <>
            <ZoneList />
            <ZoneDrawingTool />
            <DemandPanel />
          </>
        )}
      </div>
    </details>
  );
}
