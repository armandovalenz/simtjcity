// The "Spín sees your selection" chip in the panel header (DC-53): how many road segments,
// intersections and signals the next message will carry. Polled once per second like the replay
// chip, keeping only the text in state. aria-hidden: the feature that owns the selection announces it.
import { useEffect, useState, type ReactElement } from 'react';
import { useT, type MessageKey } from '../i18n/i18n';
import type { HelperBridge } from './helper-bridge';
import { REPLAY_CHIP_INTERVAL_MS } from './SpinReplayChip';
type TFunction = ReturnType<typeof useT>;
interface Counts {
  readonly edges: number;
  readonly junctions: number;
  readonly signals: number;
}
function readCounts(bridge: HelperBridge): Counts | null {
  const s = bridge.snapshot();
  // Same rule as the request: IDs only count with their network revision.
  if (s.networkRevisionId === undefined) return null;
  const counts = {
    edges: s.selectedEdgeIds?.length ?? 0,
    junctions: s.selectedJunctionIds?.length ?? 0,
    signals: s.selectedSignalIds?.length ?? 0,
  };
  return counts.edges + counts.junctions + counts.signals === 0 ? null : counts;
}
/** "2 road segments · 1 intersection · 1 signal", skipping zero counts. */
export function focusChipText(counts: Counts, t: TFunction): string {
  const part = (n: number, one: MessageKey, many: MessageKey): string[] =>
    n === 0 ? [] : [t(n === 1 ? one : many, { count: String(n) })];
  return [
    ...part(counts.edges, 'helper.focusEdgeOne', 'helper.focusEdgeMany'),
    ...part(counts.junctions, 'helper.focusJunctionOne', 'helper.focusJunctionMany'),
    ...part(counts.signals, 'helper.focusSignalOne', 'helper.focusSignalMany'),
  ].join(' · ');
}
export function SpinFocusChip({
  bridge,
}: {
  readonly bridge: HelperBridge | null;
}): ReactElement | null {
  const t = useT();
  const [counts, setCounts] = useState<Counts | null>(null);
  useEffect(() => {
    if (bridge === null) return;
    const read = (): void => {
      const next = readCounts(bridge);
      setCounts((prev) =>
        prev === next ||
        (prev !== null &&
          next !== null &&
          prev.edges === next.edges &&
          prev.junctions === next.junctions &&
          prev.signals === next.signals)
          ? prev
          : next,
      );
    };
    read();
    const id = setInterval(read, REPLAY_CHIP_INTERVAL_MS);
    return () => {
      clearInterval(id);
    };
  }, [bridge]);
  if (counts === null) return null;
  return (
    <p
      aria-hidden="true"
      data-spin-focus-chip=""
      className="m-0 inline-flex w-fit items-center rounded-full border border-line px-2 py-0.5 text-xs text-muted tabular-nums"
    >
      {focusChipText(counts, t)}
    </p>
  );
}
