// "Create scenario" control state (scenario-setup-ux R8.2, 2d-editor Requirement 25 criterion 19).
// Pure. Order of reasons: noDemand, inFlight, nameRequired, demandRequired, enabled. 2d-editor task
// 25 has not built `createControlState` yet; this is the same function the spec describes.
export type CreateReason = 'noDemand' | 'inFlight' | 'nameRequired' | 'demandRequired' | 'enabled';
export interface CreateInputs {
  readonly name: string;
  /** IDs of the listed READY demand revisions. */
  readonly readyDemandRevisionIds: readonly string[];
  readonly selectedDemandRevisionId: string | null;
  readonly inFlight: boolean;
}
export function createControlState(i: CreateInputs): CreateReason {
  if (i.readyDemandRevisionIds.length === 0) return 'noDemand';
  if (i.inFlight) return 'inFlight';
  if (i.name.trim() === '') return 'nameRequired';
  if (
    i.selectedDemandRevisionId === null ||
    !i.readyDemandRevisionIds.includes(i.selectedDemandRevisionId)
  ) {
    return 'demandRequired';
  }
  return 'enabled';
}
