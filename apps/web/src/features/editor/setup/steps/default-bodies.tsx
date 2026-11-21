// The step bodies the Setup_Panel shows by default: each reads the model and the permissions and
// renders its step view. Replace `useSetupModel` (model/setup-model.ts) when the zones and demand
// slices exist; nothing here changes.
import { useMemo, useState, type ReactElement } from 'react';
import { useAvailability, useEditorState } from '../../session/store';
import { deriveSetupProgress } from '../progress/derive-setup-progress';
import { setupInputsFromState } from '../progress/setup-inputs';
import { useSetupModel } from '../model/use-setup-model';
import type { StepBodies } from '../SetupPanel';
import type { TripsView } from '../trips/simple-view';
import { AreaStep } from './AreaStep';
import { BuildStep } from './BuildStep';
import { CreateScenarioStep } from './CreateScenarioStep';
import { EntrancesStep } from './EntrancesStep';
import { PlacesStep } from './PlacesStep';
import { TripsStep } from './TripsStep';
function Places(): ReactElement {
  const { model, actions } = useSetupModel();
  const a = useAvailability();
  return (
    <PlacesStep
      model={model}
      actions={actions}
      canManage={a['zones.draw']}
      locked={model.build.kind === 'inFlight'}
    />
  );
}
function Entrances(): ReactElement {
  const { model, actions } = useSetupModel();
  const a = useAvailability();
  return (
    <EntrancesStep
      model={model}
      actions={actions}
      canEdit={a['trafficInput.source']}
      locked={model.build.kind === 'inFlight'}
    />
  );
}
function Trips(): ReactElement {
  const { model, actions } = useSetupModel();
  const a = useAvailability();
  const [view, setView] = useState<TripsView>('simple');
  return (
    <TripsStep
      model={model}
      actions={actions}
      canEdit={a['od.cells']}
      locked={model.build.kind === 'inFlight'}
      view={view}
      onViewChange={setView}
    />
  );
}
function Build(): ReactElement {
  const { model, actions } = useSetupModel();
  const a = useAvailability();
  const state = useEditorState();
  // Building needs the three steps before it done (the Build step is not blocked).
  const ready = useMemo(
    () =>
      deriveSetupProgress(setupInputsFromState(state)).steps.find((s) => s.id === 'build')
        ?.status !== 'blocked',
    [state],
  );
  return <BuildStep model={model} actions={actions} canBuild={a['demand.build']} ready={ready} />;
}
function Create(): ReactElement {
  const { model, actions } = useSetupModel();
  const a = useAvailability();
  return (
    <CreateScenarioStep model={model} actions={actions} canCreate={a['createScenario.submit']} />
  );
}
export const DEFAULT_BODIES: StepBodies = {
  area: () => <AreaStep />,
  places: () => <Places />,
  entrances: () => <Entrances />,
  trips: () => <Trips />,
  build: () => <Build />,
  create: () => <Create />,
};
