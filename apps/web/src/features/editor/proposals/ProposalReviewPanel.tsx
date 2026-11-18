// Proposal_Review_Panel (Requirements 17.2 to 17.24). Rendered only with `proposal.ask`. An AI
// suggestion is a proposal: it is previewed on the map, checked by the same mechanical validator as
// the user's own edits, and becomes a scenario version only after an explicit "Approve" in the
// confirmation dialog. Every candidate is labeled "AI-suggested, not simulated" (17.6).
import {
  BODY_TEXT,
  FIELD_ROW,
  LIST,
  PANEL_HEADING,
  PANEL_SECTION,
  PANEL_SUBHEADING,
} from '../styles';
import {
  MAX_PLANNING_NOTE_LENGTH,
  PLANNING_GOALS,
  type D02Metric,
  type ExpectedDirectionName,
  type PlanningCandidate,
  type PlanningGoal,
} from '@simtj/contracts';
import { useId, useRef, useState, type ReactElement } from 'react';
import {
  ConfirmDialog,
  ErrorMessage,
  useLocale,
  useT,
  type MessageKey,
  buttonClass,
  CONTROL_CLASS,
} from '../../../shared';
import { hasUnsavedChanges } from '../session/editor-state';
import { useAvailability, useDispatch, useEditorState } from '../session/store';
import { approveControlState } from './proposal-preview';

const GOAL_KEYS: Readonly<Record<PlanningGoal, MessageKey>> = {
  reduce_travel_time: 'editor.proposal.goal.reduce_travel_time',
  reduce_waiting_time: 'editor.proposal.goal.reduce_waiting_time',
  reduce_total_delay: 'editor.proposal.goal.reduce_total_delay',
  increase_throughput: 'editor.proposal.goal.increase_throughput',
  reduce_stops: 'editor.proposal.goal.reduce_stops',
};

const METRIC_KEYS: Readonly<Record<D02Metric, MessageKey>> = {
  meanTravelTimeSeconds: 'editor.proposal.metric.meanTravelTimeSeconds',
  meanWaitingTimeSeconds: 'editor.proposal.metric.meanWaitingTimeSeconds',
  totalDelaySeconds: 'editor.proposal.metric.totalDelaySeconds',
  throughputVehicles: 'editor.proposal.metric.throughputVehicles',
  meanStopCount: 'editor.proposal.metric.meanStopCount',
};

const DIRECTION_KEYS: Readonly<Record<ExpectedDirectionName, MessageKey>> = {
  DECREASE: 'editor.proposal.direction.DECREASE',
  INCREASE: 'editor.proposal.direction.INCREASE',
  UNCERTAIN: 'editor.proposal.direction.UNCERTAIN',
};

function CandidateDetails(props: {
  readonly candidate: PlanningCandidate;
  readonly number: number;
}): ReactElement {
  const t = useT();
  const { candidate } = props;
  const direction = candidate.expectedDirection;
  return (
    <>
      <p className={BODY_TEXT}>
        <strong className="rounded-sm border border-label-fg bg-label-bg px-2 py-0.5 text-xs font-semibold text-label-fg">
          {t('editor.proposal.aiLabel')}
        </strong>{' '}
        {t('editor.proposal.operations', { count: String(candidate.operations.length) })}
      </p>
      <p className={BODY_TEXT}>
        <strong>{t('editor.proposal.rationale')}</strong> {candidate.rationale}
      </p>
      {candidate.assumptions.length > 0 ? (
        <>
          <p className={BODY_TEXT}>
            <strong>{t('editor.proposal.assumptions')}</strong>
          </p>
          <ul className={LIST}>
            {candidate.assumptions.map((text, i) => (
              <li key={`${String(i)}:${text}`}>{text}</li>
            ))}
          </ul>
        </>
      ) : null}
      {(candidate.risks ?? []).length > 0 ? (
        <>
          <p className={BODY_TEXT}>
            <strong>{t('editor.proposal.risks')}</strong>
          </p>
          <ul className={LIST}>
            {(candidate.risks ?? []).map((text, i) => (
              <li key={`${String(i)}:${text}`}>{text}</li>
            ))}
          </ul>
        </>
      ) : null}
      {direction === undefined ? null : (
        <p className={BODY_TEXT}>
          {t('editor.proposal.expectedDirection', {
            metric: t(METRIC_KEYS[direction.metric]),
            direction: t(DIRECTION_KEYS[direction.direction]),
          })}
        </p>
      )}
    </>
  );
}

export function ProposalReviewPanel(): ReactElement | null {
  const t = useT();
  const [locale] = useLocale();
  const state = useEditorState();
  const dispatch = useDispatch();
  const availability = useAvailability();
  const goalId = useId();
  const noteId = useId();
  const reasonId = useId();
  const approveRef = useRef<HTMLButtonElement>(null);
  const [goal, setGoal] = useState<PlanningGoal>(PLANNING_GOALS[0]);
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [confirmingReload, setConfirmingReload] = useState(false);

  if (
    !availability['proposal.ask'] ||
    state.mode !== 'version' ||
    state.load.kind !== 'ready' ||
    state.version === null
  ) {
    return null;
  }

  const planning = state.planning;
  const preview = state.preview;
  const busy = planning.kind === 'requesting' || planning.kind === 'polling';
  const ask = (): void => {
    dispatch({
      type: 'planningRequested',
      goal,
      locale,
      ...(note.trim() === '' ? {} : { note }),
    });
  };

  const control =
    preview === null
      ? null
      : approveControlState({
          allowed: availability['proposal.approve'],
          validation: preview.validation,
          networkMismatch: preview.networkMismatch,
        });
  const approving = preview?.approve.kind === 'inFlight';
  const dirty = hasUnsavedChanges(state);
  const summaryText =
    preview === null
      ? ''
      : t('editor.proposal.mergeSummary', {
          keptCount: String(preview.summary.keptCount),
          replacedCount: String(preview.summary.replacedCount),
          addedCount: String(preview.summary.addedCount),
        });
  const candidateNumber = (id: string): number =>
    planning.kind === 'ready'
      ? planning.proposal.candidates.findIndex((c) => c.candidateId === id) + 1
      : 0;

  return (
    <section className={PANEL_SECTION} aria-labelledby="ed-proposal-h">
      <h3 className={PANEL_HEADING} id="ed-proposal-h">
        {t('editor.proposal.heading')}
      </h3>
      <p className={BODY_TEXT}>{t('editor.proposal.intro')}</p>
      <div className={FIELD_ROW}>
        <label className="text-sm font-medium text-on-surface" htmlFor={goalId}>
          {t('editor.proposal.goalLabel')}
        </label>{' '}
        <select
          className={CONTROL_CLASS}
          id={goalId}
          value={goal}
          disabled={busy || preview !== null}
          onChange={(event) => {
            setGoal(event.target.value as PlanningGoal);
          }}
        >
          {PLANNING_GOALS.map((value) => (
            <option key={value} value={value}>
              {t(GOAL_KEYS[value])}
            </option>
          ))}
        </select>
      </div>
      <div className={FIELD_ROW}>
        <label className="text-sm font-medium text-on-surface" htmlFor={noteId}>
          {t('editor.proposal.noteLabel')}
        </label>{' '}
        <textarea
          className={CONTROL_CLASS}
          id={noteId}
          value={note}
          maxLength={MAX_PLANNING_NOTE_LENGTH}
          disabled={busy || preview !== null}
          onChange={(event) => {
            setNote(event.target.value);
          }}
        />
      </div>
      <button
        type="button"
        className={buttonClass('primary')}
        disabled={busy || preview !== null}
        onClick={ask}
      >
        {t('editor.proposal.ask')}
      </button>
      {busy ? (
        <p role="status" className={BODY_TEXT}>
          {t('editor.proposal.announce.requesting')}
        </p>
      ) : null}
      {planning.kind === 'failed' ? (
        <div>
          <ErrorMessage error={planning.error} onRetry={ask} />
          <button
            type="button"
            className={buttonClass()}
            onClick={() => {
              dispatch({ type: 'planningDismissed' });
            }}
          >
            {t('editor.proposal.dismiss')}
          </button>
        </div>
      ) : null}
      {planning.kind === 'ready' ? (
        <ol
          className="m-0 flex list-none flex-col gap-3 p-0"
          aria-label={t('editor.proposal.heading')}
        >
          {planning.proposal.candidates.map((candidate, index) => {
            const open = preview?.candidateId === candidate.candidateId;
            const number = index + 1;
            return (
              <li key={candidate.candidateId} className="py-0.5">
                <h4 className={PANEL_SUBHEADING}>
                  {t('editor.proposal.candidate', { number: String(number) })}
                </h4>
                <CandidateDetails candidate={candidate} number={number} />
                {open ? (
                  <div>
                    <p className={BODY_TEXT}>
                      <strong>
                        {t('editor.proposal.previewing', {
                          number: String(candidateNumber(preview.candidateId)),
                        })}
                      </strong>
                    </p>
                    <p className={BODY_TEXT}>{summaryText}</p>
                    <button
                      type="button"
                      className={buttonClass()}
                      disabled={approving}
                      onClick={() => {
                        dispatch({ type: 'previewClosed' });
                      }}
                    >
                      {t('editor.proposal.closePreview')}
                    </button>
                    {control !== null && control.kind !== 'absent' ? (
                      <>
                        <button
                          ref={approveRef}
                          type="button"
                          className={buttonClass('primary')}
                          disabled={control.kind === 'disabled' || approving}
                          aria-describedby={control.kind === 'disabled' ? reasonId : undefined}
                          onClick={() => {
                            setConfirming(true);
                          }}
                        >
                          {t('editor.proposal.approve')}
                        </button>
                        {control.kind === 'disabled' ? (
                          <span id={reasonId}>
                            {control.reason === 'networkMismatch'
                              ? t('editor.proposal.networkMismatch')
                              : t('editor.proposal.invalid', {
                                  count: String(control.errorCount),
                                })}
                          </span>
                        ) : null}
                      </>
                    ) : null}
                    {approving ? (
                      <p role="status" className={BODY_TEXT}>
                        {t('editor.proposal.announce.approving')}
                      </p>
                    ) : null}
                    {preview.approve.kind === 'failed' ? (
                      <div>
                        <ErrorMessage
                          error={preview.approve.error}
                          onRetry={() => {
                            dispatch({ type: 'approveRetry' });
                          }}
                        />
                        {preview.approve.error.envelope.code === 'VERSION_CONFLICT' ? (
                          <button
                            type="button"
                            className={buttonClass()}
                            onClick={() => {
                              if (dirty) setConfirmingReload(true);
                              else dispatch({ type: 'approveReloadConfirmed' });
                            }}
                          >
                            {t('editor.proposal.reloadLatest')}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <button
                    type="button"
                    className={buttonClass()}
                    disabled={preview !== null}
                    onClick={() => {
                      dispatch({ type: 'previewOpened', candidateId: candidate.candidateId });
                    }}
                  >
                    {t('editor.proposal.preview')}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      ) : null}
      {preview !== null ? (
        <>
          <ConfirmDialog
            open={confirming}
            title={t('editor.proposal.approveTitle')}
            body={t('editor.proposal.approveBody', {
              candidate: t('editor.proposal.candidate', {
                number: String(candidateNumber(preview.candidateId)),
              }),
              count: String(preview.patchSet.operations.length),
              versionId: state.version.version.versionId,
            })}
            confirmLabel={t('editor.proposal.approveConfirm')}
            cancelLabel={t('editor.proposal.approveCancel')}
            onConfirm={() => {
              setConfirming(false);
              dispatch({ type: 'approveRequested' });
            }}
            onCancel={() => {
              setConfirming(false);
            }}
          >
            <p className={BODY_TEXT}>{summaryText}</p>
            {dirty ? <p className={BODY_TEXT}>{t('editor.proposal.discardsUnsaved')}</p> : null}
          </ConfirmDialog>
          <ConfirmDialog
            open={confirmingReload}
            title={t('editor.conflict.discardTitle')}
            body={t('editor.conflict.discard')}
            confirmLabel={t('editor.proposal.reloadLatest')}
            cancelLabel={t('editor.conflict.keepEditing')}
            onConfirm={() => {
              setConfirmingReload(false);
              dispatch({ type: 'approveReloadConfirmed' });
            }}
            onCancel={() => {
              setConfirmingReload(false);
            }}
          />
        </>
      ) : null}
    </section>
  );
}
