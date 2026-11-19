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
    };
  }>;
}

/** Result of the realtime feature's `useLiveVehiclePoints`. */
export interface LiveVehiclePointsResult {
  readonly points: LivePointsFeatureCollection;
  readonly vehicleCount: number;
  readonly lastSampleSimTime: number | null;
  readonly isLive: boolean;
}

export interface SumoNetworkViewProps {
  readonly projectId: string;
  readonly areaId: string;
  readonly networkRevisionId: string;
  readonly livePoints?: LivePointsFeatureCollection;
}

export interface LiveParts {
  readonly SumoNetworkView: ComponentType<SumoNetworkViewProps>;
  readonly useLiveVehiclePoints: (projectId: string, runId: string) => LiveVehiclePointsResult;
}
