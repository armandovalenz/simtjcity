// Step 6, Create scenario (scenario-setup-ux R8). Name, the traffic setup in plain words (build
// date and trip total, labeled synthetic), a choice when several are READY, and "Create scenario"
// with every disabled reason as a sentence next to it, in the order of `createControlState`.
// The request needs the `scenarios.create` endpoint, whose response contract (CreateScenarioResponse)
// is not registered (gap G-03): until it is, `actions.create` is undefined and the button says so.
import { useId, type ReactElement } from 'react';
import { useT, type MessageKey } from '../../../../shared';
import { createControlState, type CreateReason } from '../create/create-state';
import type { SetupActions, SetupModel } from '../model/setup-model';
import { TechnicalDetails } from '../TechnicalDetails';
const REASON_KEY: Readonly<Record<Exclude<CreateReason, 'enabled'>, MessageKey>> = {
  noDemand: 'editor.setup.create.noDemand',
  inFlight: 'editor.setup.create.inFlight',
  nameRequired: 'editor.setup.create.nameRequired',
  demandRequired: 'editor.setup.create.demandRequired',
};
export interface CreateScenarioStepProps {
  readonly model: SetupModel;
  readonly actions: SetupActions;
  /** The user holds `scenarioVersion.save` (`createScenario.submit`). */
  readonly canCreate: boolean;
}
export function CreateScenarioStep(props: CreateScenarioStepProps): ReactElement {
  const t = useT();
  const { model, actions } = props;
  const ids = { name: useId(), reason: useId() };
  if (!props.canCreate) return <p>{t('editor.setup.create.noPermission')}</p>;
  const state = createControlState({
    name: model.scenarioName,
    readyDemandRevisionIds: model.demandRevisions.map((d) => d.demandRevisionId),
    selectedDemandRevisionId: model.selectedDemandRevisionId,
    inFlight: model.creating,
  });
  const reason =
    state !== 'enabled'
      ? t(REASON_KEY[state])
      : actions.create === undefined
        ? t('editor.setup.create.unavailable')
        : null;
  const chosen = model.demandRevisions.find(
    (d) => d.demandRevisionId === model.selectedDemandRevisionId,
  );
  return (
    <div>
      <p>{t('editor.setup.create.lead')}</p>
      {model.available ? null : <p role="note">{t('editor.setup.stub.dataNotLoaded')}</p>}
      <div>
        <label htmlFor={ids.name}>{t('editor.setup.create.name')}</label>{' '}
        <input
          id={ids.name}
          type="text"
          data-setup-field="createName"
          value={model.scenarioName}
          disabled={model.creating}
          onChange={(event) => {
            actions.setScenarioName?.(event.target.value);
          }}
        />
      </div>
      {model.demandRevisions.length > 1 ? (
        <fieldset>
          <legend>{t('editor.setup.create.choose')}</legend>
          {model.demandRevisions.map((d) => (
            <label key={d.demandRevisionId}>
              <input
                type="radio"
                name="ed-create-demand"
                checked={d.demandRevisionId === model.selectedDemandRevisionId}
                onChange={() => {
                  actions.chooseDemandRevision?.(d.demandRevisionId);
                }}
              />
              {t('editor.setup.create.optionLabel', {
                date: d.builtOn,
                trips: String(d.trips),
                note: d.note,
              })}
            </label>
          ))}
        </fieldset>
      ) : null}
      {chosen === undefined ? null : (
        <div>
          <p>
            {t('editor.setup.create.summary', {
              name: t('editor.setup.term.trafficSetup'),
              date: chosen.builtOn,
              trips: String(chosen.trips),
              label: t('labels.syntheticDemand'),
            })}
          </p>
          <TechnicalDetails>
            <p>{t('editor.setup.create.technical', { id: chosen.demandRevisionId })}</p>
          </TechnicalDetails>
        </div>
      )}
      <div>
        <button
          type="button"
          disabled={reason !== null}
          aria-describedby={ids.reason}
          onClick={actions.create}
        >
          {t('editor.setup.create.action')}
        </button>{' '}
        <span id={ids.reason}>{reason}</span>
      </div>
    </div>
  );
}
