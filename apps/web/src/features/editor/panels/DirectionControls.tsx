// DirectionControls (Requirements 2.1 to 2.3, R28): a segmented control (a radio group) with
// "Current", "Reverse" and "Two-way", and one line that says what changes against the baseline.
// "Current" restores the baseline direction; "Reverse" is the opposite one-way direction and is
// unavailable when the baseline is already two-way. Every choice is one undo step.
import { FIELDSET, LEGEND, MUTED_TEXT } from '../styles';
import type { Direction } from '@simtj/scenario-engine';
import { useId, type ReactElement } from 'react';
import { useT } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { useDispatch, useEditorState } from '../session/store';
import { useEffectiveNetwork } from './use-effective';
type Choice = 'current' | 'reversed' | 'twoWay';
const SEGMENT_KEY = {
  current: 'editor.v2.dir.current',
  reversed: 'editor.v2.dir.reversed',
  twoWay: 'editor.v2.dir.twoWay',
} as const;
const SEGMENT =
  'flex min-h-9 flex-1 cursor-pointer items-center justify-center rounded-md border border-transparent px-3 text-sm text-on-surface has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-on-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60';
export function opposite(direction: Direction): Direction {
  if (direction === 'ONE_WAY_FORWARD') return 'ONE_WAY_REVERSE';
  if (direction === 'ONE_WAY_REVERSE') return 'ONE_WAY_FORWARD';
  return direction;
}
/** Pure: the segments for a baseline direction, each with the direction it sets. */
export function directionOptions(base: Direction): ReadonlyArray<{
  readonly choice: Choice | 'oneWayForward' | 'oneWayReverse';
  readonly direction: Direction;
}> {
  // A one-way baseline offers Current, Reverse and Two-way. A two-way baseline offers Current and
  // each one-way direction: reversing a two-way road segment is not an operation (2.3).
  return base === 'TWO_WAY'
    ? [
        { choice: 'current', direction: base },
        { choice: 'oneWayForward', direction: 'ONE_WAY_FORWARD' },
        { choice: 'oneWayReverse', direction: 'ONE_WAY_REVERSE' },
      ]
    : [
        { choice: 'current', direction: base },
        { choice: 'reversed', direction: opposite(base) },
        { choice: 'twoWay', direction: 'TWO_WAY' },
      ];
}
export function DirectionControls(props: { readonly edgeId: string }): ReactElement | null {
  const t = useT();
  const te = useEditorT();
  const state = useEditorState();
  const dispatch = useDispatch();
  const eff = useEffectiveNetwork();
  const name = useId();
  const noteId = useId();
  const info = state.area?.context.edges.get(props.edgeId);
  if (info === undefined || eff === null) return null;
  const base = info.baseDirection;
  const current = eff.direction.get(props.edgeId) ?? base;
  const busy = state.save.kind === 'inFlight';
  const label = (d: Direction): string =>
    d === 'ONE_WAY_FORWARD'
      ? t('editor.direction.oneWayForward')
      : d === 'ONE_WAY_REVERSE'
        ? t('editor.direction.oneWayReverse')
        : t('editor.direction.twoWay');
  const options = directionOptions(base).map((o) => ({
    direction: o.direction,
    text:
      o.choice === 'oneWayForward' || o.choice === 'oneWayReverse'
        ? label(o.direction)
        : te(SEGMENT_KEY[o.choice]),
  }));
  const selected = current;
  return (
    <fieldset disabled={busy} className={FIELDSET} aria-describedby={noteId}>
      <legend className={LEGEND}>{te('editor.v2.dir.legend')}</legend>
      <div
        role="radiogroup"
        aria-label={te('editor.v2.dir.legend')}
        className="flex gap-1 rounded-md bg-sunken p-1"
      >
        {options.map((option) => (
          <label key={option.direction} className={SEGMENT}>
            <input
              type="radio"
              name={name}
              value={option.direction}
              className="sr-only"
              checked={selected === option.direction}
              onChange={() => {
                dispatch({
                  type: 'edit',
                  action: {
                    kind: 'setDirection',
                    edgeId: props.edgeId,
                    direction: option.direction,
                  },
                });
              }}
            />
            {option.text}
          </label>
        ))}
      </div>
      <p id={noteId} className={MUTED_TEXT} aria-live="polite">
        {current === base
          ? te('editor.v2.dir.unchanged', { state: label(base) })
          : te('editor.v2.dir.changed', { from: label(base), to: label(current) })}
      </p>
    </fieldset>
  );
}
