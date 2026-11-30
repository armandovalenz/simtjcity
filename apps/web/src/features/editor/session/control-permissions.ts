// Control_Permission_Map (Requirements 15.2, 15.3, 16.1, 17.1, 18.1, 20.1, 21.1, 22.1, 24.1, 25.7).
// The only place that maps a control to a Permission. There is no grant table here: at run time
// `check` is the shell's `can` (read through `useCan`, so a role change re-renders, 15.13) and the
// grants live in `@simtj/contracts`.
import type { Permission } from '@simtj/contracts';

export const CONTROL_IDS = [
  'direction.set',
  'direction.reverse',
  'signal.setPhase',
  'signal.add',
  'signal.remove',
  'transit.new',
  'transit.edit',
  'transit.remove',
  'undo',
  'redo',
  'save',
  'saveAsBranch',
  'createScenario.open',
  'createScenario.submit',
  'runGate',
  'proposal.ask',
  'proposal.approve',
  'studyArea.draw',
  'studyArea.corners',
  'studyArea.name',
  'studyArea.prepare',
  'zones.draw',
  'zones.editVertices',
  'zones.delete',
  'zones.name',
  'zones.kind',
  'zones.linkGateway',
  'zones.unlinkGateway',
  'zones.save',
  'trafficInput.source',
  'trafficInput.sink',
  'trafficInput.zone',
  'trafficInput.remove',
  'od.cells',
  'od.addRow',
  'od.removeRow',
  'od.timeProfile',
  'od.seed',
  'demand.build',
  'demandSwitch.open',
  'demandSwitch.submit',
  'defaultDemand.retry',
  'defaultDemand.replace',
] as const;

export type ControlId = (typeof CONTROL_IDS)[number];

const SAVE: Permission = 'scenarioVersion.save';

export const CONTROL_PERMISSION_MAP: Readonly<Record<ControlId, Permission>> = Object.freeze({
  'direction.set': SAVE,
  'direction.reverse': SAVE,
  'signal.setPhase': SAVE,
  'signal.add': SAVE,
  'signal.remove': SAVE,
  'transit.new': SAVE,
  'transit.edit': SAVE,
  'transit.remove': SAVE,
  undo: SAVE,
  redo: SAVE,
  save: SAVE,
  saveAsBranch: SAVE,
  'createScenario.open': SAVE,
  'createScenario.submit': SAVE,
  runGate: 'run.create',
  'proposal.ask': 'proposal.request',
  'proposal.approve': 'proposal.approve',
  'studyArea.draw': 'studyArea.prepare',
  'studyArea.corners': 'studyArea.prepare',
  'studyArea.name': 'studyArea.prepare',
  'studyArea.prepare': 'studyArea.prepare',
  'zones.draw': 'zones.manage',
  'zones.editVertices': 'zones.manage',
  'zones.delete': 'zones.manage',
  'zones.name': 'zones.manage',
  'zones.kind': 'zones.manage',
  'zones.linkGateway': 'zones.manage',
  'zones.unlinkGateway': 'zones.manage',
  'zones.save': 'zones.manage',
  'trafficInput.source': 'demand.edit',
  'trafficInput.sink': 'demand.edit',
  'trafficInput.zone': 'demand.edit',
  'trafficInput.remove': 'demand.edit',
  'od.cells': 'demand.edit',
  'od.addRow': 'demand.edit',
  'od.removeRow': 'demand.edit',
  'od.timeProfile': 'demand.edit',
  'od.seed': 'demand.edit',
  'demand.build': 'demand.edit',
  'demandSwitch.open': 'demand.edit',
  'demandSwitch.submit': 'demand.edit',
  'defaultDemand.retry': 'demand.edit',
  'defaultDemand.replace': 'demand.edit',
});

export type ControlAvailability = Readonly<Record<ControlId, boolean>>;

export function deriveControlAvailability(check: (p: Permission) => boolean): ControlAvailability {
  return Object.freeze(
    Object.fromEntries(CONTROL_IDS.map((id) => [id, check(CONTROL_PERMISSION_MAP[id])])),
  ) as ControlAvailability;
}

/** Everything denied: the availability before a session exists. */
export const NO_CONTROLS: ControlAvailability = deriveControlAvailability(() => false);
