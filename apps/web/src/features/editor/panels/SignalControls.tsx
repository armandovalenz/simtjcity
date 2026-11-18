// SignalControls (Requirements 3.1, 3.3): a phase table with base and effective durations, one
// integer input per phase, and the total cycle length. An input commits on Enter or blur, so one
// typed number is one undo step. A value outside 1 to 300 shows the message beside the field and
// dispatches nothing.
import { BODY_TEXT, TABLE, TABLE_CAPTION, TD, TH } from '../styles';
import { MAX_SIGNAL_PHASE_SECONDS, MIN_SIGNAL_PHASE_SECONDS } from '@simtj/contracts';
import { useId, useState, type ReactElement } from 'react';
import { useT, CONTROL_CLASS } from '../../../shared';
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

export function SignalControls(props: { readonly junctionId: string }): ReactElement | null {
  const t = useT();
  const state = useEditorState();
  const eff = useEffectiveNetwork();
  const info = state.area?.context.junctions.get(props.junctionId);
  if (info === undefined || eff === null) return null;
  const effective = eff.phaseDurations.get(props.junctionId);
  const busy = state.save.kind === 'inFlight';
  const total = info.phases.reduce(
    (sum, phase) => sum + (effective?.get(phase.phaseId) ?? phase.durationSeconds),
    0,
  );
  return (
    <div className="flex flex-col gap-2">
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
      <p className={`${BODY_TEXT} font-semibold`}>
        {t('editor.signal.cycleTotal', { seconds: String(total) })}
      </p>
    </div>
  );
}
