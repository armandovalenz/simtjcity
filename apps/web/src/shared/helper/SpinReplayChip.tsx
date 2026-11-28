// The "Spín sees the replay moment" chip in the panel header (DC-52). It shows the playback mode,
// the view and the simulation clock the next message will carry. The clock ticks all the time, so
// the chip polls the bridge once per second and keeps only the text in state: no tick re-renders
// the page or the panel. It is aria-hidden, so nothing is announced as the clock moves.
import { useEffect, useState, type ReactElement } from 'react';
import { useT } from '../i18n/i18n';
import type { HelperBridge } from './helper-bridge';
/** `HH:MM:SS` for a simulation time in seconds (whole seconds, rounded down). */
export function formatSimClock(seconds: number): string {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${two(Math.floor(whole / 3600))}:${two(Math.floor((whole % 3600) / 60))}:${two(whole % 60)}`;
}
export const REPLAY_CHIP_INTERVAL_MS = 1000;
interface Parts {
  readonly live: boolean;
  readonly view: string;
  readonly clock: string;
}
function readParts(bridge: HelperBridge): Parts | null {
  const { runId, scenarioId, playback } = bridge.snapshot();
  // Same rule as the request: playback only counts with a run, and a run with a scenario.
  if (playback === undefined || runId === undefined || scenarioId === undefined) return null;
  return {
    live: playback.mode === 'LIVE',
    view: playback.view,
    clock: formatSimClock(playback.simTimeSeconds),
  };
}
export function SpinReplayChip({
  bridge,
}: {
  readonly bridge: HelperBridge | null;
}): ReactElement | null {
  const t = useT();
  const [parts, setParts] = useState<Parts | null>(null);
  useEffect(() => {
    if (bridge === null) return;
    const read = (): void => {
      const next = readParts(bridge);
      setParts((prev) =>
        prev === next ||
        (prev !== null &&
          next !== null &&
          prev.live === next.live &&
          prev.view === next.view &&
          prev.clock === next.clock)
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
  if (parts === null) return null;
  const text = t(parts.live ? 'helper.contextLive' : 'helper.contextReplay', {
    view: parts.view,
    clock: parts.clock,
  });
  return (
    <p
      aria-hidden="true"
      data-spin-replay-chip=""
      className="m-0 inline-flex w-fit items-center rounded-full border border-line px-2 py-0.5 text-xs text-muted tabular-nums"
    >
      {text}
    </p>
  );
}
