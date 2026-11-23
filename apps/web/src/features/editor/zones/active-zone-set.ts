// Active_Zone_Set precedence (Requirement 19.1, A-15). Pure.
import { utcTimestampToEpochMillis, type ZoneSetPointer } from '@simtj/contracts';

export interface ActiveZoneSetInput {
  /** The "Choose zone set" selection of this session. */
  readonly userChoice: string | null;
  /** The zone set of the loaded version's demand revision. */
  readonly versionDemandZoneSet: string | null;
  readonly readyPointers: readonly ZoneSetPointer[];
}

/** The newest `READY` pointer by `createdAt`; ties break on the larger revision ID. */
export function newestReadyPointer(pointers: readonly ZoneSetPointer[]): ZoneSetPointer | null {
  let best: ZoneSetPointer | null = null;
  let bestTime = Number.NEGATIVE_INFINITY;
  for (const p of pointers) {
    const time = utcTimestampToEpochMillis(p.createdAt);
    if (
      best === null ||
      time > bestTime ||
      (time === bestTime && p.zoneSetRevisionId > best.zoneSetRevisionId)
    ) {
      best = p;
      bestTime = time;
    }
  }
  return best;
}

/** User choice, else the demand revision's zone set, else the newest `READY` pointer, else `null`. */
export function chooseActiveZoneSet(i: ActiveZoneSetInput): string | null {
  if (i.userChoice !== null) return i.userChoice;
  if (i.versionDemandZoneSet !== null) return i.versionDemandZoneSet;
  return newestReadyPointer(i.readyPointers)?.zoneSetRevisionId ?? null;
}
