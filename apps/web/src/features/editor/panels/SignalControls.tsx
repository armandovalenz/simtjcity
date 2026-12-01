// SignalControls (Requirements 3.1, 3.3, R28): one slider per phase with the live cycle total and a
// phase strip preview, each phase saying what changes against the baseline. A slider commits when
// the pointer is released, a key is released or focus leaves, so one gesture is one undo step. The
// precise integer inputs (commit on Enter or blur; a value outside 1 to 300 dispatches nothing)
// live in the collapsible "Advanced" section.
import { BODY_TEXT, MUTED_TEXT, TABLE, TABLE_CAPTION, TD, TH } from '../styles';
import {
  MAX_SIGNAL_CYCLE_SECONDS,
  MAX_SIGNAL_PHASE_SECONDS,
  MIN_SIGNAL_CYCLE_SECONDS,
  MIN_SIGNAL_PHASE_SECONDS,
} from '@simtj/contracts';
import { isGrandfatheredCycle, resetSignalJunctionIds } from '@simtj/scenario-engine';
import { useId, useState, type ReactElement } from 'react';
import { useT, buttonClass, CONTROL_CLASS } from '../../../shared';
import { SIGNAL_CONTROLS_ID } from '../context-menu/focus-ids';
import { EditorDialog, useDialogHost } from '../shared-ui/EditorDialog';
import { sliderKeyValue } from './slider-keys';
import { useEditorT } from '../i18n/editor-messages';
import { useDispatch, useEditorState } from '../session/store';
import { useEffectiveNetwork } from './use-effective';

export function parsePhaseSeconds(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const value = Number(text.trim());
  return value >= MIN_SIGNAL_PHASE_SECONDS && value <= MAX_SIGNAL_PHASE_SECONDS ? value : null;
}

function PhaseRow(props: {
  readonly junctionId: string;
  readonly phaseId: string;
  readonly base: number;
  readonly effective: number;
  readonly disabled: boolean;
}): ReactElement {
  const t = useT();
  const dispatch = useDispatch();
  const inputId = useId();
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const commit = (): void => {
    if (draft === null) return;
    const seconds = parsePhaseSeconds(draft);
    if (seconds === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setDraft(null);
    if (seconds !== props.effective) {
      dispatch({
        type: 'edit',
        action: {
          kind: 'setSignalPhase',
          junctionId: props.junctionId,
          phaseId: props.phaseId,
          durationSeconds: seconds,
        },
      });
    }
  };
  return (
    <tr>
      <th scope="row" className={TD}>
        {props.phaseId}
      </th>
      <td className={TD}>{String(props.base)}</td>
      <td className={TD}>{String(props.effective)}</td>
      <td className={`${TD} flex flex-col gap-1`}>
        <label htmlFor={inputId} className="text-xs text-muted">
          {t('editor.signal.phaseLabel', { phaseId: props.phaseId })}
        </label>
        <input
          className={CONTROL_CLASS}
          id={inputId}
          type="text"
          inputMode="numeric"
          disabled={props.disabled}
          value={draft ?? String(props.effective)}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(event) => {
            setDraft(event.target.value);
            setInvalid(false);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit();
            }
          }}
        />
        {invalid ? (
          <span id={errorId} className="text-xs text-danger-text">
            {t('editor.signal.invalidDuration')}
          </span>
        ) : null}
      </td>
    </tr>
  );
}

function PhaseSlider(props: {
  readonly junctionId: string;
  readonly phaseId: string;
  readonly base: number;
  readonly effective: number;
  readonly draft: number | null;
  readonly disabled: boolean;
  readonly onDraft: (seconds: number | null) => void;
}): ReactElement {
  const te = useEditorT();
  const dispatch = useDispatch();
  const id = useId();
  const shown = props.draft ?? props.effective;
  const commit = (): void => {
    const value = props.draft;
    props.onDraft(null);
    if (value !== null && value !== props.effective) {
      dispatch({
        type: 'edit',
        action: {
          kind: 'setSignalPhase',
          junctionId: props.junctionId,
          phaseId: props.phaseId,
          durationSeconds: value,
        },
      });
    }
  };
  const delta = shown - props.base;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex justify-between text-sm font-medium text-on-surface">
        <span>{te('editor.v2.signal.slider', { phaseId: props.phaseId })}</span>
        <span>{te('editor.v2.signal.sliderText', { seconds: String(shown) })}</span>
      </label>
      <input
        id={id}
        type="range"
        min={MIN_SIGNAL_PHASE_SECONDS}
        max={MAX_SIGNAL_PHASE_SECONDS}
        step={1}
        value={shown}
        disabled={props.disabled}
        aria-valuetext={te('editor.v2.signal.sliderText', { seconds: String(shown) })}
        className="w-full accent-primary"
        onChange={(event) => {
          props.onDraft(Number(event.target.value));
        }}
        onKeyDown={(event) => {
          const next = sliderKeyValue(
            event.key,
            shown,
            MIN_SIGNAL_PHASE_SECONDS,
            MAX_SIGNAL_PHASE_SECONDS,
          );
          if (next === null) return;
          event.preventDefault();
          props.onDraft(next);
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className={MUTED_TEXT}>
        {delta === 0
          ? te('editor.v2.signal.same')
          : te('editor.v2.signal.delta', { delta: `${delta > 0 ? '+' : ''}${String(delta)}` })}
      </span>
    </div>
  );
}
const INLINE_PHASES = 3;
export function SignalControls(props: { readonly junctionId: string }): ReactElement | null {
  const t = useT();
  const te = useEditorT();
  const state = useEditorState();
  const eff = useEffectiveNetwork();
  const [drafts, setDrafts] = useState<ReadonlyMap<string, number>>(new Map());
  const host = useDialogHost<{ readonly rowKey: string | null }>(
    'phases',
    te('editor.v2.signal.phasesDialogTitle'),
    (rowKey) => ({ rowKey }),
  );
  const info = state.area?.context.junctions.get(props.junctionId);
  if (info === undefined || eff === null) return null;
  // A removed group mate resets this signal's program: the old phases would be shown as if they
  // were the new ones, and the runner rejects a phase edit here. Show why instead of the phases.
  const programReset =
    state.area !== null &&
    state.working !== null &&
    resetSignalJunctionIds(state.area.context, state.working).has(props.junctionId);
  if (programReset) {
    return (
      <p role="note" className={BODY_TEXT} data-testid="signal-reset-note">
        {te('editor.signal.resetNote')}
      </p>
    );
  }
  const effective = eff.phaseDurations.get(props.junctionId);
  const busy = state.save.kind === 'inFlight';
  const durationOf = (phaseId: string, fallback: number): number =>
    drafts.get(phaseId) ?? effective?.get(phaseId) ?? fallback;
  const total = info.phases.reduce((sum, p) => sum + durationOf(p.phaseId, p.durationSeconds), 0);
  const baseTotal = info.phases.reduce((sum, p) => sum + p.durationSeconds, 0);
  // A cycle the network revision already had out of range stays editable unless the change makes
  // it worse (ED-3, A-30); the validation list then shows a warning instead of this alert.
  const outOfRange =
    (total < MIN_SIGNAL_CYCLE_SECONDS || total > MAX_SIGNAL_CYCLE_SECONDS) &&
    !isGrandfatheredCycle(baseTotal, total);
  const cycleAlert = outOfRange ? (
    <p role="alert" className="m-0 text-sm text-danger-text">
      {te('editor.v2.signal.cycleOut', {
        min: String(MIN_SIGNAL_CYCLE_SECONDS),
        max: String(MAX_SIGNAL_CYCLE_SECONDS),
      })}
    </p>
  ) : null;
  const sliders = (
    <>
      {info.phases.map((phase) => (
        <PhaseSlider
          key={phase.phaseId}
          junctionId={props.junctionId}
          phaseId={phase.phaseId}
          base={phase.durationSeconds}
          effective={effective?.get(phase.phaseId) ?? phase.durationSeconds}
          draft={drafts.get(phase.phaseId) ?? null}
          disabled={busy}
          onDraft={(seconds) => {
            setDrafts((prev) => {
              const next = new Map(prev);
              if (seconds === null) next.delete(phase.phaseId);
              else next.set(phase.phaseId, seconds);
              return next;
            });
          }}
        />
      ))}
    </>
  );
  return (
    <div id={SIGNAL_CONTROLS_ID} className="flex flex-col gap-3">
      {info.phases.length <= INLINE_PHASES ? (
        sliders
      ) : (
        <div className="flex flex-col gap-2">
          <p className={BODY_TEXT} data-testid="phases-summary">
            {te('editor.v2.signal.phaseCount', { count: String(info.phases.length) })}
          </p>
          <div>
            <button
              ref={host.openerRef}
              type="button"
              className={buttonClass('primary')}
              onClick={() => {
                host.tryOpen({ rowKey: null });
              }}
            >
              {te('editor.v2.signal.editPhases')}
            </button>
          </div>
          {host.open === null ? null : (
            <EditorDialog
              name="phases"
              title={te('editor.v2.signal.phasesDialogTitle')}
              onClose={host.close}
              onLeaveForMap={host.leaveForMap}
              pickFocus={(body) => body.querySelector<HTMLElement>('input, button')}
            >
              <div className="flex flex-col gap-3">{sliders}</div>
              <p className={`${BODY_TEXT} font-semibold`} aria-live="polite">
                {te('editor.v2.signal.cycle', { total: String(total), base: String(baseTotal) })}
              </p>
              {cycleAlert}
            </EditorDialog>
          )}
        </div>
      )}
      <div
        role="img"
        aria-label={te('editor.v2.signal.strip')}
        className="flex h-8 w-full overflow-hidden rounded-md border border-line"
      >
        {info.phases.map((phase, index) => (
          <div
            key={phase.phaseId}
            style={{ flexGrow: durationOf(phase.phaseId, phase.durationSeconds), flexBasis: 0 }}
            className={`flex items-center justify-center overflow-hidden text-xs font-semibold text-on-surface ${
              index % 2 === 0 ? 'bg-sunken' : 'bg-surface'
            } border-r border-line last:border-r-0`}
            aria-hidden="true"
          >
            {phase.phaseId}
          </div>
        ))}
      </div>
      <p className={`${BODY_TEXT} font-semibold`} aria-live="polite">
        {te('editor.v2.signal.cycle', { total: String(total), base: String(baseTotal) })}
      </p>
      {cycleAlert}
      <details>
        <summary className="cursor-pointer text-sm font-medium text-on-surface">
          {te('editor.v2.advanced')}
        </summary>
        <table className={TABLE}>
          <caption className={TABLE_CAPTION}>{t('editor.signal.caption')}</caption>
          <thead>
            <tr>
              <th scope="col" className={TH}>
                {t('editor.signal.colPhase')}
              </th>
              <th scope="col" className={TH}>
                {t('editor.signal.colBase')}
              </th>
              <th scope="col" className={TH}>
                {t('editor.signal.colEffective')}
              </th>
              <th scope="col" className={TH}>
                {t('editor.signal.colEdit')}
              </th>
            </tr>
          </thead>
          <tbody>
            {info.phases.map((phase) => (
              <PhaseRow
                key={phase.phaseId}
                junctionId={props.junctionId}
                phaseId={phase.phaseId}
                base={phase.durationSeconds}
                effective={effective?.get(phase.phaseId) ?? phase.durationSeconds}
                disabled={busy}
              />
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
