// The two feature exports the live run page composes. Declared structurally here, because the
// app may not import a Feature_Module's types (only `registry.ts` reaches a feature, via import()).
import type { ComponentType } from 'react';

export interface LivePointsFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: ReadonlyArray<{
    readonly type: 'Feature';
    readonly id: string;
    readonly geometry: { readonly type: 'Point'; readonly coordinates: [number, number] };
    readonly properties: {
      readonly vehicleId: string;
      readonly speedMps: number;
      readonly headingDeg: number;
      readonly vehicleType?: string;
      readonly prevLon?: number;
      readonly prevLat?: number;
      readonly prevHeadingDeg?: number;
    };
  }>;
}

/** Result of the realtime feature's `useLiveVehiclePoints`. */
export interface LiveVehiclePointsResult {
  readonly points: LivePointsFeatureCollection;
  readonly vehicleCount: number;
  readonly lastSampleSimTime: number | null;
  readonly isLive: boolean;
  /** Monotonic ms when the newest sample arrived; with `sampleIntervalMs` it drives interpolation. */
  readonly sampleReceivedAtMs: number | null;
  readonly sampleIntervalMs: number | null;
}
/** Timing the map view uses to glide vehicles between samples. */
export interface LiveTiming {
  readonly sampleReceivedAtMs: number;
  readonly sampleIntervalMs: number;
}

export interface SumoNetworkViewProps {
  readonly projectId: string;
  readonly areaId: string;
  readonly networkRevisionId: string;
  readonly livePoints?: LivePointsFeatureCollection;
  readonly liveTiming?: LiveTiming;
}

export interface LiveParts {
  readonly SumoNetworkView: ComponentType<SumoNetworkViewProps>;
  readonly useLiveVehiclePoints: (projectId: string, runId: string) => LiveVehiclePointsResult;
}
