// Create_Scenario_Dialog logic (Requirements 25.10, 25.11, 25.12, 25.19). Pure.
import type { ContractOf } from '@simtj/contracts';

export type CreateScenarioRequest = ContractOf<'CreateScenarioRequest'>;

/** What the dialog needs of a listed `DemandPointerView`; the full view is assignable. */
export type ListedRevision = Pick<ContractOf<'DemandPointerView'>, 'demandRevisionId'>;

export interface CreateScenarioInput {
  readonly name: string;
  /** The `READY` demand revisions of the Active_Zone_Set, as listed by the server. */
  readonly revisions: readonly ListedRevision[];
  readonly selectedId: string | null;
  /** False when the study area has no `READY` zone set revision. */
  readonly hasReadyZoneSet: boolean;
  readonly inFlight: boolean;
}

export type CreateControlState =
  | { readonly kind: 'enabled' }
  | {
      readonly kind: 'disabled';
      readonly reasonKey:
        | 'editor.createScenario.noDemand'
        | 'editor.createScenario.nameRequired'
        | 'editor.createScenario.demandRequired'
        | 'editor.createScenario.inFlight';
    };

/** The reasons are checked in this order: no demand, request in flight, name, then selection. */
export function createControlState(input: CreateScenarioInput): CreateControlState {
  if (!input.hasReadyZoneSet || input.revisions.length === 0) {
    return { kind: 'disabled', reasonKey: 'editor.createScenario.noDemand' };
  }
  if (input.inFlight) return { kind: 'disabled', reasonKey: 'editor.createScenario.inFlight' };
  if (input.name.trim() === '') {
    return { kind: 'disabled', reasonKey: 'editor.createScenario.nameRequired' };
  }
  if (
    input.selectedId === null ||
    !input.revisions.some((r) => r.demandRevisionId === input.selectedId)
  ) {
    return { kind: 'disabled', reasonKey: 'editor.createScenario.demandRequired' };
  }
  return { kind: 'enabled' };
}

/** Exactly `name` (trimmed), `areaId` and `demandRevisionId` (25.12). */
export function toCreateScenarioRequest(
  name: string,
  areaId: string,
  demandRevisionId: string,
): CreateScenarioRequest {
  return { name: name.trim(), areaId, demandRevisionId };
}
