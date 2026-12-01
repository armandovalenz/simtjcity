// The Replay 2D exports the replay page composes. Declared structurally here, because the app may
// not import a Feature_Module's types (only `registry.ts` reaches a feature, via import()).
import type { ComponentType, ReactNode } from 'react';
import type { SumoNetworkViewProps } from './live-parts';

export interface ViewModeSwitchProps {
  readonly mode: '2d' | '3d';
  readonly replayable: boolean;
  readonly disabledReason: 'none' | 'notSucceeded';
  readonly onChange: (mode: '2d' | '3d') => void;
}
/** The coarse part of the playback `ReplaySessionView` the page reads. */
export interface ReplaySessionSummary {
  readonly status: 'idle' | 'loading' | 'ready' | 'blocked' | 'error';
  readonly replayable: boolean;
}
export interface ReplayParts {
  readonly ReplaySessionProvider: ComponentType<{
    readonly projectId: string;
    readonly runId: string | null;
    readonly children: ReactNode;
  }>;
  readonly useReplaySession: () => ReplaySessionSummary;
  readonly PlaybackView3D: ComponentType;
  readonly Replay2DLayer: ComponentType;
  readonly ReplayControls: ComponentType;
  readonly ReplayLegend: ComponentType;
  readonly ReplayDisclosure: ComponentType;
  /** Non-blocking aria-live chip (2D only): loading vehicles, none at this time. Takes no props. */
  readonly ReplayStatusChip: ComponentType;
  readonly ViewModeSwitch: ComponentType<ViewModeSwitchProps>;
  readonly SumoNetworkView: ComponentType<SumoNetworkViewProps & { readonly children?: ReactNode }>;
}
