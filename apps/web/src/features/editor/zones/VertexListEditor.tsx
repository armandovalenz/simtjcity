// Vertex_List_Editor (Requirements 20.6, 20.7, 20.19): the keyboard and screen-reader twin of the
// zone polygon on the map. One row per vertex in ring order with labeled longitude and latitude
// inputs, "Add vertex after", "Remove vertex", "Move up" and "Move down".
import { LIST } from '../styles';
import { buttonClass, CONTROL_CLASS } from '../../../shared';
import { useEffect, useId, useState, type ReactElement } from 'react';
import { useEditorT } from '../i18n/editor-messages';
import { useAvailability, useDispatch } from '../session/store';
import { formatCorner, roundCoord } from '../study-area/box-draft';
import type { ZoneDraftZone } from './zone-draft';

function CoordInput(props: {
  readonly label: string;
  readonly value: number;
  readonly onCommit: (v: number) => void;
}): ReactElement {
  const id = useId();
  const shown = formatCorner(props.value);
  const [text, setText] = useState(shown);
  useEffect(() => {
    setText(shown);
  }, [shown]);
  const commit = (): void => {
    const v = Number(text.trim());
    if (text.trim() === '' || !Number.isFinite(v)) setText(shown);
    else if (roundCoord(v) !== props.value) props.onCommit(roundCoord(v));
  };
  return (
    <span>
      <label className="text-sm font-medium text-on-surface" htmlFor={id}>
        {props.label}
      </label>{' '}
      <input
        className={CONTROL_CLASS}
        id={id}
        type="text"
        inputMode="decimal"
        size={12}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
      />
    </span>
  );
}

export function VertexListEditor(props: { readonly zone: ZoneDraftZone }): ReactElement | null {
  const t = useEditorT();
  const dispatch = useDispatch();
  const availability = useAvailability();
  if (!availability['zones.editVertices']) return null;
  const { zone } = props;
  const n = zone.vertices.length;
  const op = (o: Parameters<typeof dispatch>[0]): void => {
    dispatch(o);
  };
  return (
    <ol className={LIST} aria-label={t('editor.zones.editVertices')}>
      {zone.vertices.map((v, i) => {
        const number = String(i + 1);
        const next = zone.vertices[(i + 1) % n] ?? v;
        return (
          <li key={`${String(i)}:${String(v[0])}:${String(v[1])}`}>
            <CoordInput
              label={t('editor.zones.vertex.longitude', { n: number })}
              value={v[0]}
              onCommit={(lon) => {
                op({
                  type: 'zoneVertexOp',
                  zoneId: zone.zoneId,
                  op: { kind: 'move', index: i, to: [lon, v[1]] },
                });
              }}
            />{' '}
            <CoordInput
              label={t('editor.zones.vertex.latitude', { n: number })}
              value={v[1]}
              onCommit={(lat) => {
                op({
                  type: 'zoneVertexOp',
                  zoneId: zone.zoneId,
                  op: { kind: 'move', index: i, to: [v[0], lat] },
                });
              }}
            />{' '}
            <button
              type="button"
              className={buttonClass()}
              aria-label={t('editor.zones.vertex.addAfter', { n: number })}
              onClick={() => {
                op({
                  type: 'zoneVertexOp',
                  zoneId: zone.zoneId,
                  op: {
                    kind: 'add',
                    after: i,
                    at: [roundCoord((v[0] + next[0]) / 2), roundCoord((v[1] + next[1]) / 2)],
                  },
                });
              }}
            >
              {t('editor.zones.vertex.add')}
            </button>{' '}
            <button
              type="button"
              className={buttonClass()}
              aria-label={t('editor.zones.vertex.removeN', { n: number })}
              onClick={() => {
                op({ type: 'zoneVertexOp', zoneId: zone.zoneId, op: { kind: 'remove', index: i } });
              }}
            >
              {t('editor.zones.vertex.remove')}
            </button>{' '}
            <button
              type="button"
              className={buttonClass()}
              disabled={i === 0}
              aria-label={t('editor.zones.vertex.moveUpN', { n: number })}
              onClick={() => {
                op({ type: 'zoneVertexOp', zoneId: zone.zoneId, op: { kind: 'up', index: i } });
              }}
            >
              {t('editor.zones.vertex.moveUp')}
            </button>{' '}
            <button
              type="button"
              className={buttonClass()}
              disabled={i === n - 1}
              aria-label={t('editor.zones.vertex.moveDownN', { n: number })}
              onClick={() => {
                op({ type: 'zoneVertexOp', zoneId: zone.zoneId, op: { kind: 'down', index: i } });
              }}
            >
              {t('editor.zones.vertex.moveDown')}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
