// Feature registry (Requirements 4.1, 4.2, 12.1; WS-16). The only file in src/app that reaches a
// Feature_Module, and only through import(), so each module lands in its own chunk.
//
// Entries are discovered with a lazy `import.meta.glob`, so a Feature_Module whose `index.tsx` has
// not merged yet does not break the build: its route renders the "not available" state instead.
// Once the entry exists the glob picks it up and it is its own chunk, as before (4.1).
import type { ComponentType } from 'react';
import type { RealtimeControllerFactory } from '../../shared/realtime-host/realtime-host';
import type { LiveParts } from './live-parts';
import { FeatureNotAvailable } from './FeatureNotAvailable';
import { pickRealtimeController, type RealtimeControllerModule } from './pick-realtime-controller';
import {
  retryableLazy,
  type FeatureEntryProps,
  type FeatureName,
  type RetryableLazy,
} from './retryable-lazy';

type EntryModule = RealtimeControllerModule & {
  readonly default: ComponentType<FeatureEntryProps>;
};
export type FeatureLoaders = Readonly<Record<string, () => Promise<unknown>>>;

const FEATURE_NAMES: readonly FeatureName[] = ['editor', 'playback', 'realtime', 'comparison'];

const entryPath = (name: FeatureName): string => `../../features/${name}/index.tsx`;

/** Built from a loader map so tests can pass a double instead of a real feature directory. */
export function createFeatureRegistry(loaders: FeatureLoaders): {
  readonly FEATURES: Readonly<Record<FeatureName, RetryableLazy>>;
  readonly loadRealtimeController: () => Promise<RealtimeControllerFactory>;
  readonly loadLiveParts: () => Promise<LiveParts>;
} {
  const load = (name: FeatureName): Promise<unknown> | undefined => loaders[entryPath(name)]?.();
  const FEATURES = Object.fromEntries(
    FEATURE_NAMES.map((name) => [
      name,
      retryableLazy(async () => {
        const loaded = load(name);
        if (loaded === undefined) return { default: FeatureNotAvailable };
        return (await loaded) as EntryModule;
      }),
    ]),
  ) as Record<FeatureName, RetryableLazy>;
  return {
    FEATURES,
    /** Rejects when the entry is missing or lacks the export (runtime check of WS-16). */
    loadRealtimeController: async () => {
      const loaded = load('realtime');
      return pickRealtimeController(loaded === undefined ? {} : ((await loaded) as EntryModule));
    },
    /** The editor's `SumoNetworkView` and the realtime `useLiveVehiclePoints`. Rejects if absent. */
    loadLiveParts: async () => {
      const [editor, realtime] = (await Promise.all([load('editor'), load('realtime')])) as [
        { readonly SumoNetworkView?: unknown } | undefined,
        { readonly useLiveVehiclePoints?: unknown } | undefined,
      ];
      const view = editor?.SumoNetworkView;
      const hook = realtime?.useLiveVehiclePoints;
      if (typeof view !== 'function' || typeof hook !== 'function') {
        throw new Error('SumoNetworkView or useLiveVehiclePoints is not exported');
      }
      return { SumoNetworkView: view, useLiveVehiclePoints: hook } as LiveParts;
    },
  };
}

const registry = createFeatureRegistry(
  import.meta.glob('../../features/*/index.tsx', { eager: false }),
);
export const FEATURES = registry.FEATURES;
/** One dynamic import, the same `realtime` chunk the route uses. Rejects without the export. */
export const loadRealtimeController = registry.loadRealtimeController;
/** One dynamic import per feature, the same chunks the routes use. */
export const loadLiveParts = registry.loadLiveParts;
