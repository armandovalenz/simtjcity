// One citation of every contract type, for tests.
import type { HelperCitation } from './helper-endpoints';
export const CITATIONS: readonly HelperCitation[] = [
  { type: 'edge', edgeId: 'e1', networkRevisionId: 'net-1', source: 'NETWORK_REVISION' },
  { type: 'junction', junctionId: 'j1', networkRevisionId: 'net-1', source: 'NETWORK_REVISION' },
  { type: 'trafficSignal', signalId: 'tl1', networkRevisionId: 'net-1', source: 'PATCH_SET' },
  { type: 'transitRoute', routeId: 'r1', networkRevisionId: 'net-1', source: 'TRANSIT_CATALOG' },
  { type: 'scenario', scenarioId: 'scn-1', networkRevisionId: 'net-1', source: 'SCENARIO' },
  {
    type: 'scenarioVersion',
    scenarioId: 'scn-1',
    scenarioVersionId: 'v000001',
    networkRevisionId: 'net-1',
    source: 'SCENARIO_VERSION',
  },
  {
    type: 'demandRevision',
    demandRevisionId: 'demand-1',
    networkRevisionId: 'net-1',
    source: 'DEMAND_REVISION',
  },
  {
    type: 'zoneSet',
    zoneSetRevisionId: 'zones-1',
    networkRevisionId: 'net-1',
    source: 'ZONE_SET',
  },
  { type: 'run', runId: 'run-1', networkRevisionId: 'net-1', source: 'RUN' },
  {
    type: 'metric',
    metric: 'meanTravelTimeSeconds',
    runId: 'run-1',
    networkRevisionId: 'net-1',
    source: 'RESULT_MANIFEST',
  },
];
