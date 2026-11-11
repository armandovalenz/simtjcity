// Message_Catalog keys the Run_Status_Panel and Stored_Run_View read (design X-04, X-14).
// Pure data. Values live in the shell catalogs (`en-US.json`, `es-MX.json`), `realtime` namespace.
import { FAILURE_CATEGORIES, RUN_STATUSES } from '@simtj/contracts';

/** Full `realtime.<key>` message keys. */
export const REALTIME_CATALOG_KEYS: readonly string[] = [
  ...RUN_STATUSES.map((s) => `realtime.status.${s}`),
  'realtime.announce.status',
  'realtime.announce.progress',
  'realtime.announce.connection.reconnecting',
  'realtime.announce.connection.offline',
  'realtime.connection.connected',
  'realtime.connection.reconnecting',
  'realtime.connection.reconnectingAttempt',
  'realtime.connection.offline',
  'realtime.reconnect',
  'realtime.lastKnown',
  'realtime.lastKnownNotLive',
  'realtime.stale',
  'realtime.staleNoUpdates',
  'realtime.telemetryNote',
  'realtime.telemetrySampled',
  'realtime.replayHandoff',
  'realtime.replayHandoffVerified',
  'realtime.replayOpensWhenFinished',
  'realtime.openReplay',
  'realtime.liveNotConnected',
  'realtime.runFailed',
  'realtime.runCancelled',
  ...FAILURE_CATEGORIES.map((c) => `realtime.failure.${c}`),
  'realtime.liveUnavailableForRole',
  'realtime.storedStatus',
  'realtime.simulatedNote',
  'realtime.simulationOutputNote',
  'realtime.title',
  'realtime.progressLabel',
  'realtime.connectionLabel',
  'realtime.warningsLabel',
];
