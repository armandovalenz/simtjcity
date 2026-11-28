// How one Helper citation is shown: the message key and its values. An exhaustive switch over
// `citation.type`, so a new contract citation type fails the typecheck until it is handled.
import type { HelperCitation } from './helper-endpoints';
export type CitationLabelKey =
  | 'helper.citationEdge'
  | 'helper.citationJunction'
  | 'helper.citationSignal'
  | 'helper.citationRoute'
  | 'helper.citationScenario'
  | 'helper.citationScenarioVersion'
  | 'helper.citationDemandRevision'
  | 'helper.citationZoneSet'
  | 'helper.citationRun'
  | 'helper.citationMetric';
export interface CitationDisplay {
  readonly key: CitationLabelKey;
  readonly values: Readonly<Record<string, string>>;
  /** Stable list key: type plus every ID the label shows, plus the source. */
  readonly listKey: string;
}
export function citationDisplay(citation: HelperCitation): CitationDisplay {
  const make = (key: CitationLabelKey, values: Record<string, string>): CitationDisplay => ({
    key,
    values,
    listKey: `${citation.type}:${Object.values(values).join(':')}:${citation.source}`,
  });
  switch (citation.type) {
    case 'edge':
      return make('helper.citationEdge', { id: citation.edgeId });
    case 'junction':
      return make('helper.citationJunction', { id: citation.junctionId });
    case 'trafficSignal':
      return make('helper.citationSignal', { id: citation.signalId });
    case 'transitRoute':
      return make('helper.citationRoute', { id: citation.routeId });
    case 'scenario':
      return make('helper.citationScenario', { id: citation.scenarioId });
    case 'scenarioVersion':
      return make('helper.citationScenarioVersion', { id: citation.scenarioVersionId });
    case 'demandRevision':
      return make('helper.citationDemandRevision', { id: citation.demandRevisionId });
    case 'zoneSet':
      return make('helper.citationZoneSet', { id: citation.zoneSetRevisionId });
    case 'run':
      return make('helper.citationRun', { id: citation.runId });
    case 'metric':
      return make('helper.citationMetric', { metric: citation.metric, runId: citation.runId });
  }
}
