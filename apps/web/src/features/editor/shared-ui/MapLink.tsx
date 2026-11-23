// MapLink: a road, place, intersection or stop name that is also a way to see it on the map. It is
// a button styled as a link ("Calle Paseo de los Héroes" plus an external-link icon) named "Show {name} on the map". It
// selects and highlights the feature and moves the camera with the existing events (`select`,
// `showOnMap`, `zoneHighlighted`). Inside an EditorDialog it also closes the dialog, because the map
// is behind the backdrop, and leaves a "Back to ..." chip that reopens the dialog on the same row.
import type { ReactElement } from 'react';
import { Icon } from '../../../shared';
import { useEditorT } from '../i18n/editor-messages';
import { useDispatch } from '../session/store';
import { useDialogContext } from './EditorDialog';

export type MapTarget =
  | { readonly kind: 'edge' | 'junction' | 'stop'; readonly id: string }
  | { readonly kind: 'place'; readonly id: string }
  | { readonly kind: 'ids'; readonly ids: readonly string[] }
  | { readonly kind: 'desireLine'; readonly id: string; readonly lineLabel: string };

export const MAP_LINK_CLASS =
  'm-0 inline cursor-pointer border-0 bg-transparent p-0 text-left text-sm font-medium text-focus underline underline-offset-2 hover:no-underline';

export function MapLink(props: {
  readonly target: MapTarget;
  /** The visible name, already translated or a street name. */
  readonly label: string;
  /** The row of the dialog that holds the link; the Back chip reopens the dialog on it. */
  readonly rowKey?: string;
  readonly className?: string;
}): ReactElement {
  const t = useEditorT();
  const dispatch = useDispatch();
  const dialog = useDialogContext();
  const { target } = props;
  const activate = (): void => {
    if (target.kind === 'place') {
      dispatch({ type: 'zoneHighlighted', zoneId: target.id });
    } else if (target.kind === 'desireLine') {
      dispatch({ type: 'desireLineHighlighted', lineId: target.id, label: target.lineLabel });
    } else if (target.kind === 'ids') {
      dispatch({ type: 'showOnMap', ids: target.ids });
    } else {
      dispatch({ type: 'select', selection: { kind: target.kind, id: target.id } });
      dispatch({ type: 'showOnMap', ids: [target.id] });
    }
    dialog?.leaveForMap(props.rowKey ?? null);
  };
  return (
    <button
      type="button"
      className={props.className ?? MAP_LINK_CLASS}
      aria-label={t('editor.mapLink.show', { name: props.label })}
      onClick={activate}
    >
      {props.label}
      <Icon name="external-link" size={14} className="ml-1 inline align-[-2px]" />
    </button>
  );
}
