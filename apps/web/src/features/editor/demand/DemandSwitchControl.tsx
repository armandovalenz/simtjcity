// Demand_Switch_Control (Requirement 24). "Current demand: {id} (synthetic)" for every role. With
// `demand.edit`: "Change demand revision" lists the READY revisions of the Active_Zone_Set except the
// current one, with the comparability warning; "Switch demand" in a confirmation dialog with
// "Cancel" focused is the only control that sends the request. Disabled while the street changes
// are unsaved (24.7). Not rendered in Area_Mode (25.5).
import { BODY_TEXT, FIELDSET, LEGEND, PANEL_SECTION, PANEL_SUBHEADING } from '../styles';
import { useId, useRef, useState, type ReactElement } from 'react';
import { CONTROL_CLASS, ConfirmDialog, ErrorMessage, buttonClass } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { hasUnsavedChanges } from '../session/editor-state';
import { useAvailability, useDispatch, useEditorState } from '../session/store';

const MAX_INLINE_REVISIONS = 3;
export function DemandSwitchControl(): ReactElement | null {
  const t = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const openRef = useRef<HTMLButtonElement>(null);
  const reasonId = useId();
  const selectId = useId();
  const warningId = useId();
  const [listing, setListing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  if (state.mode !== 'version' || state.version === null || state.load.kind !== 'ready')
    return null;
  const current = state.version.version.demandRevisionId;
  const canSwitch = availability['demandSwitch.open'];
  const dirty = hasUnsavedChanges(state);
  const demand = state.demand;
  const revisions =
    demand.revisions.kind === 'ready'
      ? demand.revisions.items.filter((r) => r.demandRevisionId !== current)
      : [];
  const built =
    demand.build.kind === 'ready' && demand.build.build.demandRevisionId !== undefined
      ? demand.build.build.demandRevisionId
      : null;
  const offered =
    built !== null && built !== current && !revisions.some((r) => r.demandRevisionId === built)
      ? [{ demandRevisionId: built }, ...revisions]
      : revisions;
  const target = demand.switchTarget;
  const sw = demand.switchState;
  const busy = sw.kind === 'inFlight';
  const warning = (
    <p id={warningId} className={BODY_TEXT}>
      <span aria-hidden="true">{t('editor.common.warningMark')} </span>
      {t('editor.demandSwitch.warning')}
    </p>
  );

  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-demand-switch-h">
      <h4 className={PANEL_SUBHEADING} id="ed-demand-switch-h">
        {t('editor.demandSwitch.open')}
      </h4>
      <p className={BODY_TEXT}>
        {t(
          state.defaultDemand.versionDemandIsDefault
            ? 'editor.demandSwitch.currentDefault'
            : 'editor.demandSwitch.current',
          { demandRevisionId: current },
        )}
      </p>
      {canSwitch ? (
        <>
          <button
            ref={openRef}
            type="button"
            className={buttonClass()}
            disabled={dirty || busy || state.projectGone}
            aria-describedby={dirty ? reasonId : undefined}
            aria-expanded={listing}
            onClick={() => {
              if (!listing) dispatch({ type: 'demandRevisionsRequested' });
              setListing(!listing);
            }}
          >
            {t('editor.demandSwitch.open')}
          </button>
          {dirty ? <span id={reasonId}> {t('editor.demandSwitch.unsaved')}</span> : null}
          {listing && !dirty ? (
            <div>
              {warning}
              {demand.revisions.kind === 'loading' ? (
                <p role="status" className={BODY_TEXT}>
                  {t('editor.load.loading')}
                </p>
              ) : null}
              {demand.revisions.kind === 'failed' ? (
                <ErrorMessage error={demand.revisions.error} />
              ) : null}
              {demand.revisions.kind === 'ready' && offered.length === 0 ? (
                <p className={BODY_TEXT}>{t('editor.demandSwitch.noOther')}</p>
              ) : null}
              {offered.length > MAX_INLINE_REVISIONS ? (
                // Many revisions: one select, not a stacked radio list in the side column.
                <div className="flex flex-col gap-1">
                  <label htmlFor={selectId} className="text-sm font-medium text-on-surface">
                    {t('editor.createScenario.demandRevision')}
                  </label>
                  <select
                    id={selectId}
                    className={CONTROL_CLASS}
                    value={target ?? ''}
                    onChange={(event) => {
                      if (event.target.value === '') return;
                      dispatch({
                        type: 'demandSwitchTarget',
                        demandRevisionId: event.target.value,
                      });
                    }}
                  >
                    <option value="">{t('editor.demandSwitch.choose')}</option>
                    {offered.map((r) => (
                      <option key={r.demandRevisionId} value={r.demandRevisionId}>
                        {t('editor.createScenario.demandOption', {
                          demandRevisionId: r.demandRevisionId,
                        })}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <fieldset className={FIELDSET}>
                  <legend className={LEGEND}>{t('editor.createScenario.demandRevision')}</legend>
                  {offered.map((r) => (
                    <div key={r.demandRevisionId}>
                      <label>
                        <input
                          type="radio"
                          name="ed-demand-switch"
                          checked={target === r.demandRevisionId}
                          onChange={() => {
                            dispatch({
                              type: 'demandSwitchTarget',
                              demandRevisionId: r.demandRevisionId,
                            });
                          }}
                        />{' '}
                        {t('editor.createScenario.demandOption', {
                          demandRevisionId: r.demandRevisionId,
                        })}
                      </label>
                    </div>
                  ))}
                </fieldset>
              )}
              <button
                type="button"
                className={buttonClass()}
                disabled={target === null || busy}
                onClick={() => {
                  setConfirming(true);
                }}
              >
                {t('editor.demandSwitch.submit')}
              </button>
            </div>
          ) : null}
          <ConfirmDialog
            open={confirming && target !== null}
            title={t('editor.demandSwitch.open')}
            body={t('editor.demandSwitch.confirm', { demandRevisionId: target ?? '' })}
            confirmLabel={t('editor.demandSwitch.submit')}
            cancelLabel={t('editor.common.cancel')}
            onConfirm={() => {
              setConfirming(false);
              setListing(false);
              dispatch({ type: 'demandSwitchRequested' });
              openRef.current?.focus();
            }}
            onCancel={() => {
              setConfirming(false);
            }}
          >
            {warning}
          </ConfirmDialog>
          {busy ? (
            <p role="status" className={BODY_TEXT}>
              {t('editor.demandSwitch.inFlight')}
            </p>
          ) : null}
          {sw.kind === 'failed' ? (
            <div>
              {sw.error.envelope.code === 'VALIDATION_ERROR' &&
              (
                (sw.error.envelope as { fieldErrors?: Array<{ code: string }> }).fieldErrors ?? []
              ).some((f) => f.code === 'DEMAND_REVISION_UNCHANGED') ? (
                <p role="alert" className={BODY_TEXT}>
                  {t('editor.demandSwitch.error.DEMAND_REVISION_UNCHANGED')}
                </p>
              ) : null}
              <ErrorMessage
                error={sw.error}
                onRetry={() => {
                  dispatch({ type: 'demandSwitchRetry' });
                }}
              />
              {sw.error.envelope.code === 'VERSION_CONFLICT' ? (
                <button
                  type="button"
                  className={buttonClass()}
                  onClick={() => {
                    dispatch({ type: 'demandSwitchReloadConfirmed' });
                  }}
                >
                  {t('editor.conflict.reload')}
                </button>
              ) : null}
              <button
                type="button"
                className={buttonClass()}
                onClick={() => {
                  dispatch({ type: 'demandSwitchDismissed' });
                }}
              >
                {t('editor.save.dismiss')}
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
