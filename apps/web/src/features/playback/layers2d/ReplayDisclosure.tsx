// ReplayDisclosure (task 31.3, Requirements 7.8, 19.7): the data label text and the disclosure that
// the vehicles are simulated over synthetic demand. The text comes from the Message_Catalog, and the
// label follows the view model: the 2D view never binds a live feed, so it cannot say LIVE (16.1).
import type { ReactElement } from 'react';
import { useT, type MessageKey } from '../../../shared';
import { useReplayT } from '../replay/replay-catalog';
import { useReplaySessionInternal } from '../replay/ReplaySessionProvider';

const MODE_KEY: Record<string, MessageKey> = {
  REPLAY: 'labels.replay',
  NO_RUN: 'labels.noRun',
};

export function ReplayDisclosure(): ReactElement {
  const t = useT();
  const rt = useReplayT();
  const { vm } = useReplaySessionInternal();
  const labelKey = MODE_KEY[vm.dataMode];
  return (
    <p className="m-0 flex flex-wrap items-baseline gap-2 text-sm text-on-surface">
      {labelKey === undefined ? null : (
        <span className="font-mono text-xs font-semibold uppercase tracking-wide">
          {t(labelKey)}
        </span>
      )}
      <span>{rt('replay2dDisclosure')}</span>
    </p>
  );
}
