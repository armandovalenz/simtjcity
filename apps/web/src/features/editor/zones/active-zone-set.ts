// Active_Zone_Set choice (2d-editor design "Zones", Requirement 19.1, A-15). Pure.
// Precedence: the user's choice, else the zone set of the open demand revision, else the newest
// READY pointer by `createdAt` (ties: the later in the list), else null.
import type { ContractOf } from '@simtj/contracts';

export type ZoneSetPointerRecord = ContractOf<'ZoneSetPointer'>;

export interface ActiveZoneSetInput {
  readonly userChoice: string | null;
  readonly versionDemandZoneSet: string | null;
  readonly readyPointers: readonly ZoneSetPointerRecord[];
}

export function chooseActiveZoneSet(input: ActiveZoneSetInput): string | null {
  if (input.userChoice !== null) return input.userChoice;
  if (input.versionDemandZoneSet !== null) return input.versionDemandZoneSet;
  let best: ZoneSetPointerRecord | null = null;
  for (const p of input.readyPointers) {
    // On equal timestamps the later entry wins: callers list pointers in creation order.
    if (best === null || p.createdAt >= best.createdAt) best = p;
  }
  return best?.zoneSetRevisionId ?? null;
}
