// Text of a selected desire line for the popover: both places and the summed volume, labeled as an
// assumption (scenario-setup-ux R6.11, R9.9). Pure over the model.
import type { useT } from '../../../shared';
import type { SetupModel } from './model/setup-model';

export function desireLineSelectionText(
  selectionId: string,
  model: SetupModel,
  t: ReturnType<typeof useT>,
): string | null {
  const [from, to] = selectionId.split('>');
  if (from === undefined || to === undefined) return null;
  const name = (id: string): string => model.places.find((p) => p.zoneId === id)?.name ?? id;
  const volume = model.draft.odMatrix
    .filter((c) => c.originZoneId === from && c.destinationZoneId === to)
    .reduce((n, c) => n + c.vehiclesPerHour, 0);
  return t('editor.setup.popover.desire', {
    from: name(from),
    to: name(to),
    volume: String(volume),
  });
}
