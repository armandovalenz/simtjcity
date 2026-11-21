// The popover of a gateway road or a place (scenario-setup-ux R9.3): street name, how cars use it
// and the place, for what the pointer or keyboard focus is on, else for the current selection.
// It is text in the page, so it is also the text twin of the icons (R9.10). A place or a road with
// nothing to show renders nothing.
import type { ReactElement } from 'react';
import { useT, type MessageKey } from '../../../shared';
import { useEditorState } from '../session/store';
import { desireLineSelectionText } from './desire-text';
import { choiceOf, countChoices, type EntranceChoice } from './entrances/choice';
import { useMapFocusOptional } from './focus/map-focus-context';
import { useSetupModel } from './model/use-setup-model';
import { showsDesireLines } from './focus/map-focus';

const CHOICE_KEY: Readonly<Record<EntranceChoice, MessageKey>> = {
  enter: 'editor.setup.term.carsEnter',
  leave: 'editor.setup.term.carsLeave',
  both: 'editor.setup.entrances.both',
  none: 'editor.setup.entrances.none',
};

export function MapPopover(): ReactElement | null {
  const t = useT();
  const focus = useMapFocusOptional();
  const state = useEditorState();
  const { model } = useSetupModel();
  if (!model.available) return null;
  const sel = state.selection;
  const target =
    focus?.hover ??
    (sel?.kind === 'edge' && model.places.some((p) => p.gateways.some((g) => g.edgeId === sel.id))
      ? ({ kind: 'gateway', edgeId: sel.id } as const)
      : model.zones.selectedZoneId !== null
        ? ({ kind: 'zone', zoneId: model.zones.selectedZoneId } as const)
        : null);
  let text: string | null = null;
  if (target?.kind === 'gateway') {
    for (const p of model.places) {
      const g = p.gateways.find((x) => x.edgeId === target.edgeId);
      if (g !== undefined) {
        text = t('editor.setup.popover.gateway', {
          road: g.roadName,
          choice: t(CHOICE_KEY[choiceOf(g.direction)]),
          place: p.name,
        });
        break;
      }
    }
  } else if (target?.kind === 'zone') {
    const p = model.places.find((x) => x.zoneId === target.zoneId);
    if (p !== undefined) {
      const { enters, leaves } = countChoices(p);
      text = t('editor.setup.popover.zone', {
        name: p.name,
        kind: t(
          p.kind === 'INTERNAL'
            ? 'editor.setup.places.badge.internal'
            : 'editor.setup.places.badge.surrounding',
        ),
        enters: String(enters),
        leaves: String(leaves),
      });
    }
  }
  const desire =
    sel?.kind === 'desireLine' && focus !== null && showsDesireLines(focus.step, focus.overrides)
      ? desireLineSelectionText(sel.id, model, t)
      : null;
  if (text === null && desire === null) return null;
  return (
    <div
      role="status"
      style={{
        position: 'absolute',
        left: 8,
        bottom: 8,
        maxWidth: 360,
        background: '#ffffff',
        color: '#111827',
        border: '1px solid #1f2937',
        borderRadius: 4,
        padding: '4px 8px',
      }}
    >
      {text === null ? null : <p style={{ margin: 0 }}>{text}</p>}
      {desire === null ? null : <p style={{ margin: 0 }}>{desire}</p>}
    </div>
  );
}
