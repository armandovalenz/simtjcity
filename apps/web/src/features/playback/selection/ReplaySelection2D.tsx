// ReplaySelectionPanel: the selection panel and info card for the 2D replay. The web shell composes
// it next to `ReplayControls` and `ReplayLegend` (it renders in the app layout, outside the map
// wrapper, like them). It reads the same Replay_Session store as the 3D view and loads the run's
// whole-run edge metrics itself, because the 2D layer does not.
import type { ReactElement } from 'react';
import { useLogger } from '../../../shared';
import { useReplaySessionInternal } from '../replay/ReplaySessionProvider';
import { useEdgeMetrics } from '../session/use-edge-metrics';
import { SelectionInfoCard } from './SelectionInfoCard';
import { SelectionPanel } from './SelectionPanel';

export function ReplaySelectionPanel(): ReactElement | null {
  const s = useReplaySessionInternal();
  const logger = useLogger();
  const edgeMetrics = useEdgeMetrics(
    s.session.results,
    s.run,
    s.deps.fetchFn,
    logger,
    s.correlationId,
  );
  if (!s.view.replayable) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="replay-selection-2d">
      <SelectionPanel controller={s.selection} />
      <SelectionInfoCard controller={s.selection} edgeMetrics={edgeMetrics} />
    </div>
  );
}
