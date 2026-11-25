// Step 6, Create (scenario-setup-ux R8): the existing create-scenario flow. "Create base scenario"
// and "Options" stay in Area preparation (the quick path). Here the user who built their own traffic
// opens the same Create_Scenario_Dialog (`createScenarioOpened`), with the built traffic setup
// preselected once the server lists it. Permission is `createScenario.open`, as for the quick path.
import { useEffect, useRef, type ReactElement } from 'react';
import { buttonClass } from '../../../../shared';
import { useEditorT } from '../../i18n/editor-messages';
import { useAvailability, useDispatch, useEditorState } from '../../session/store';
import { BODY_TEXT } from '../../styles';
import { TechnicalDetails } from '../TechnicalDetails';
export function CreateStep(): ReactElement {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const cs = state.createScenario;
  const built =
    state.demand.build.kind === 'ready'
      ? (state.demand.build.build.demandRevisionId ?? null)
      : null;
  const wantBuilt = useRef(false);
  // The dialog lists the READY traffic setups once; pick the one just built, one time per opening.
  useEffect(() => {
    if (!wantBuilt.current || cs === null) return;
    if (!cs.open) return;
    if (cs.revisions.kind !== 'ready') return;
    wantBuilt.current = false;
    if (built !== null && cs.revisions.items.some((r) => r.demandRevisionId === built)) {
      dispatch({ type: 'createScenarioSelect', demandRevisionId: built });
    }
  }, [cs, built, dispatch]);
  const canCreate = availability['createScenario.open'];
  const ready = built !== null || state.defaultDemand.current?.status === 'READY';
  return (
    <>
      <p className={BODY_TEXT}>
        {built !== null
          ? t('editor.setup.create.readyBuilt')
          : ready
            ? t('editor.setup.create.readyDefault')
            : t('editor.setup.create.notReady')}
      </p>
      {canCreate ? (
        <div>
          <button
            type="button"
            className={buttonClass('primary')}
            data-setup-field="createName"
            disabled={!ready || state.projectGone || cs?.open === true}
            onClick={() => {
              wantBuilt.current = built !== null;
              dispatch({
                type: 'createScenarioOpened',
                name: t('editor.setup.create.defaultName'),
              });
            }}
          >
            {t('editor.setup.create.open')}
          </button>
        </div>
      ) : (
        <p className={BODY_TEXT} tabIndex={-1} data-setup-field="createName">
          {t('editor.setup.create.readOnly')}
        </p>
      )}
      <TechnicalDetails>
        <span>{t('editor.setup.technical.revision', { id: built ?? '' })}</span>
      </TechnicalDetails>
    </>
  );
}
