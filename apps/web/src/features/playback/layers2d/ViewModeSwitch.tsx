// ViewModeSwitch (task 31.4, Requirement 19): presentational "2D" / "3D" choice. It owns no route
// logic: the app holds `?view=` and passes `mode`. It renders outside both views, so it stays mounted
// and keeps focus while a view is replaced (19.9). One announcement per user action (19.8).
import { useId, type ReactElement } from 'react';
import { announce, Button } from '../../../shared';
import { useReplayT } from '../replay/replay-catalog';

export interface ViewModeSwitchProps {
  mode: '2d' | '3d';
  replayable: boolean;
  disabledReason: 'none' | 'notSucceeded';
  onChange(mode: '2d' | '3d'): void;
}

export function ViewModeSwitch(p: ViewModeSwitchProps): ReactElement {
  const rt = useReplayT();
  const reasonId = useId();
  const twoDDisabled = !p.replayable || p.disabledReason === 'notSucceeded';
  const choose = (mode: '2d' | '3d'): void => {
    if (mode === p.mode) return;
    if (mode === '2d' && twoDDisabled) return;
    p.onChange(mode);
    announce(rt(mode === '2d' ? 'viewAnnounce2d' : 'viewAnnounce3d'));
  };
  return (
    <div className="flex flex-col gap-1">
      <div role="group" aria-label={rt('viewMode')} className="flex gap-2">
        <Button
          aria-pressed={p.mode === '2d'}
          disabled={twoDDisabled}
          aria-describedby={twoDDisabled ? reasonId : undefined}
          onClick={() => {
            choose('2d');
          }}
        >
          {rt('view2d')}
        </Button>
        <Button
          aria-pressed={p.mode === '3d'}
          onClick={() => {
            choose('3d');
          }}
        >
          {rt('view3d')}
        </Button>
      </div>
      {twoDDisabled && p.disabledReason === 'notSucceeded' ? (
        <p id={reasonId} className="m-0 text-sm text-muted">
          {rt('replay2dUnavailable')}
        </p>
      ) : null}
    </div>
  );
}
