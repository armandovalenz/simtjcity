// "To do" list (scenario-setup-ux R10.1 to R10.3). Pure, over the same inputs and the same progress
// as the step statuses. Up to three items, in the fixed step order Area, Places, Entrances and
// exits, Trips, Build, Create. Only steps that are open (not `done`, not `blocked`) contribute.
import type { MessageKey } from '../../../../shared';
import {
  hasDirectionMismatch,
  surroundingNeeds,
  type SetupInputs,
  type SetupProgress,
  type StepId,
} from './derive-setup-progress';
export const MAX_TODO_ITEMS = 3;
export type TodoField =
  | 'name'
  | 'box'
  | 'addPlace'
  | 'entrance'
  | 'exit'
  | 'tripVolume'
  | 'tripErrors'
  | 'buildButton'
  | 'createName';
export interface TodoItem {
  readonly id: string;
  readonly step: StepId;
  readonly field: TodoField;
  readonly textKey: MessageKey;
  readonly textParams: Readonly<Record<string, string>>;
  /** Present for items about one place, so the button can focus its row. */
  readonly zoneId?: string;
}
function itemsFor(step: StepId, inputs: SetupInputs): TodoItem[] {
  switch (step) {
    case 'area':
      return [
        { id: 'area', step, field: 'box', textKey: 'editor.setup.todo.area', textParams: {} },
      ];
    case 'places':
      return [
        {
          id: 'places',
          step,
          field: 'addPlace',
          textKey: 'editor.setup.todo.places',
          textParams: {},
        },
      ];
    case 'entrances': {
      const out: TodoItem[] = [];
      for (const s of inputs.surrounding) {
        const need = surroundingNeeds(s);
        if (need.entrance) {
          out.push({
            id: `entrance:${s.zoneId}`,
            step,
            field: 'entrance',
            textKey: 'editor.setup.todo.entranceMissing',
            textParams: { zoneName: s.name },
            zoneId: s.zoneId,
          });
        }
        if (need.exit) {
          out.push({
            id: `exit:${s.zoneId}`,
            step,
            field: 'exit',
            textKey: 'editor.setup.todo.exitMissing',
            textParams: { zoneName: s.name },
            zoneId: s.zoneId,
          });
        }
      }
      return out;
    }
    case 'trips':
      return inputs.draftHasErrors
        ? [
            {
              id: 'tripsErrors',
              step,
              field: 'tripErrors',
              textKey: 'editor.setup.todo.tripsErrors',
              textParams: {},
            },
          ]
        : [
            {
              id: 'trips',
              step,
              field: 'tripVolume',
              textKey: 'editor.setup.todo.trips',
              textParams: {},
            },
          ];
    case 'build':
      return [
        {
          id: 'build',
          step,
          field: 'buildButton',
          textKey:
            inputs.build.kind === 'succeeded'
              ? 'editor.setup.todo.buildStale'
              : 'editor.setup.todo.build',
          textParams: {},
        },
      ];
    case 'create':
      return [
        {
          id: 'create',
          step,
          field: 'createName',
          // While `scenarios.create` cannot be sent from here (G-03), the item does not tell the
          // user to create the scenario; it says that creating is not available yet.
          textKey:
            inputs.createAvailable === true
              ? 'editor.setup.todo.create'
              : 'editor.setup.todo.createUnavailable',
          textParams: {},
        },
      ];
  }
}
export function deriveTodoList(progress: SetupProgress, inputs: SetupInputs): readonly TodoItem[] {
  const out: TodoItem[] = [];
  for (const step of progress.steps) {
    if (step.status === 'blocked') continue;
    // A direction mismatch keeps Entrances `done` but blocks Build, so it is still listed here.
    const mismatch =
      step.id === 'entrances' && !inputs.scenarioExists && hasDirectionMismatch(inputs);
    if (step.status === 'done' && !mismatch) continue;
    for (const item of itemsFor(step.id, inputs)) {
      out.push(item);
      if (out.length === MAX_TODO_ITEMS) return out;
    }
  }
  return out;
}
/**
 * The `data-setup-field` target the item's button focuses (R10.1). Items about one place name its
 * row: `entrance:{zoneId}` and `exit:{zoneId}`.
 */
export function todoTarget(item: TodoItem): string {
  return item.zoneId === undefined ? item.field : `${item.field}:${item.zoneId}`;
}
/** The sentence shown when the list is empty (R10.3). */
export function todoEmptyKey(mode: 'area' | 'edit'): MessageKey {
  return mode === 'edit' ? 'editor.setup.todo.readyEdit' : 'editor.setup.todo.readyArea';
}
