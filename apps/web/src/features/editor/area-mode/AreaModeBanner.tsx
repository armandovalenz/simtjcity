// Area_Mode banner and "Create scenario" (Requirements 25.2, 25.3, 25.7, 25.8). The control renders
// only with `scenarioVersion.save` and a READY study area; no hidden or disabled element exists for
// other roles.
import { useRef, type ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { CreateScenarioDialog } from './CreateScenarioDialog';

export function AreaModeBanner(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const openRef = useRef<HTMLButtonElement>(null);
  if (state.mode !== 'area' || state.load.kind !== 'ready' || state.area === null) return null;
  const canCreate = availability['createScenario.open'] && state.area.area.status === 'READY';
  return (
    <div role="region" aria-label={t('editor.areaMode.banner')}>
      <p>
        <strong>{t('editor.areaMode.banner')}</strong>
      </p>
      {canCreate ? (
        <>
          <button
            ref={openRef}
            type="button"
            disabled={state.projectGone}
            onClick={() => {
              dispatch({ type: 'createScenarioOpened' });
            }}
          >
            {t('editor.createScenario.open')}
          </button>
          <CreateScenarioDialog returnFocusTo={openRef} />
        </>
      ) : null}
    </div>
  );
}
