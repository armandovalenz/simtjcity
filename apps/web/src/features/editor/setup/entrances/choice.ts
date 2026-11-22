// Three-way entrance choice (scenario-setup-ux R5.2 to R5.5, R5.8). Maps the user's words to the
// Traffic_Input flags of 2d-editor Requirement 21: "Cars enter here" is SOURCE, "Cars leave here"
// is SINK, "Both" is BOTH. Pure. Keeps one Traffic_Input per `edgeId` (RF-20).
import type { OdCell, TrafficInput } from '@simtj/contracts';
import type { PlaceVM } from '../model/types';
import type { SurroundingInput } from '../progress/derive-setup-progress';
export type EntranceChoice = 'none' | 'enter' | 'leave' | 'both';
export const ENTRANCE_CHOICES: readonly EntranceChoice[] = ['enter', 'leave', 'both', 'none'];
const TO_DIRECTION: Readonly<Record<Exclude<EntranceChoice, 'none'>, TrafficInput['direction']>> = {
  enter: 'SOURCE',
  leave: 'SINK',
  both: 'BOTH',
};
export function choiceOf(direction: TrafficInput['direction'] | null): EntranceChoice {
  switch (direction) {
    case 'SOURCE':
      return 'enter';
    case 'SINK':
      return 'leave';
    case 'BOTH':
      return 'both';
    case null:
      return 'none';
  }
}
/** The next Traffic_Input list after the user picks `choice` for `edgeId` of `zoneId`. */
export function setChoice(
  inputs: readonly TrafficInput[],
  edgeId: string,
  zoneId: string,
  choice: EntranceChoice,
): TrafficInput[] {
  const rest = inputs.filter((i) => i.edgeId !== edgeId);
  if (choice === 'none') return rest;
  return [...rest, { edgeId, zoneId, direction: TO_DIRECTION[choice] }];
}
export interface EntranceCounts {
  readonly enters: number;
  readonly leaves: number;
}
/** A road that is "Both" counts as an entrance and as an exit. */
export function countChoices(place: PlaceVM): EntranceCounts {
  let enters = 0;
  let leaves = 0;
  for (const g of place.gateways) {
    if (g.direction === 'SOURCE' || g.direction === 'BOTH') enters += 1;
    if (g.direction === 'SINK' || g.direction === 'BOTH') leaves += 1;
  }
  return { enters, leaves };
}
/** Surrounding places in the shape `deriveSetupProgress` reads (R5.8: only used directions count). */
export function surroundingInputs(
  places: readonly PlaceVM[],
  odMatrix: readonly OdCell[],
): SurroundingInput[] {
  return places
    .filter((p) => p.kind === 'SURROUNDING')
    .map((p) => {
      const { enters, leaves } = countChoices(p);
      return {
        zoneId: p.zoneId,
        name: p.name,
        usesAsOrigin: odMatrix.some((c) => c.originZoneId === p.zoneId && c.vehiclesPerHour > 0),
        usesAsDestination: odMatrix.some(
          (c) => c.destinationZoneId === p.zoneId && c.vehiclesPerHour > 0,
        ),
        entranceCount: enters,
        exitCount: leaves,
      };
    });
}
/** The two Traffic_Input flags that `trafficInputSet` carries for a choice. */
export function flagsOf(choice: EntranceChoice): { source: boolean; sink: boolean } {
  return {
    source: choice === 'enter' || choice === 'both',
    sink: choice === 'leave' || choice === 'both',
  };
}
