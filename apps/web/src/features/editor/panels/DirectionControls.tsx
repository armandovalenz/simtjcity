// DirectionControls (Requirements 2.1 to 2.3): a radio group for the three directions and a
// "Reverse direction" button, disabled while the effective direction is two-way.
import { FIELDSET, LEGEND, MUTED_TEXT, RADIO_LABEL } from '../styles';
import type { Direction } from '@simtj/scenario-engine';
import { useId, type ReactElement } from 'react';
import { useT, buttonClass } from '../../../shared';
import { useDispatch, useEditorState } from '../session/store';
import { useEffectiveNetwork } from './use-effective';

const OPTIONS: ReadonlyArray<{
  value: Direction;
  label: 'oneWayForward' | 'oneWayReverse' | 'twoWay';
}> = [
  { value: 'ONE_WAY_FORWARD', label: 'oneWayForward' },
  { value: 'ONE_WAY_REVERSE', label: 'oneWayReverse' },
  { value: 'TWO_WAY', label: 'twoWay' },
];

export function DirectionControls(props: { readonly edgeId: string }): ReactElement | null {
  const t = useT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const eff = useEffectiveNetwork();
  const name = useId();
  const noteId = useId();
  const info = state.area?.context.edges.get(props.edgeId);
  if (info === undefined || eff === null) return null;
  const current = eff.direction.get(props.edgeId) ?? info.baseDirection;
  const busy = state.save.kind === 'inFlight';
  const twoWay = current === 'TWO_WAY';
  return (
    <fieldset disabled={busy} className={FIELDSET}>
      <legend className={LEGEND}>{t('editor.direction.legend')}</legend>
      {OPTIONS.map((option) => (
        <label key={option.value} className={RADIO_LABEL}>
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={current === option.value}
            onChange={() => {
              dispatch({
                type: 'edit',
                action: { kind: 'setDirection', edgeId: props.edgeId, direction: option.value },
              });
            }}
          />
          {t(
            option.label === 'oneWayForward'
              ? 'editor.direction.oneWayForward'
              : option.label === 'oneWayReverse'
                ? 'editor.direction.oneWayReverse'
                : 'editor.direction.twoWay',
          )}
        </label>
      ))}
      <button
        type="button"
        className={buttonClass()}
        disabled={twoWay}
        aria-describedby={twoWay ? noteId : undefined}
        onClick={() => {
          dispatch({ type: 'edit', action: { kind: 'reverseDirection', edgeId: props.edgeId } });
        }}
      >
        {t('editor.direction.reverse')}
      </button>
      {twoWay ? (
        <p id={noteId} className={MUTED_TEXT}>
          {t('editor.direction.twoWayNotReversible')}
        </p>
      ) : null}
    </fieldset>
  );
}
