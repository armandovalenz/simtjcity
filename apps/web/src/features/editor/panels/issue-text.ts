// Issue text (Requirements 6.1 to 6.3, 12.2; ED-14). Maps an IssueCode to its catalog key and fills
// the {roadSegment}, {intersection}, {route} and {stop} parameters from the street names of
// `roads.geojson`, falling back to the ID. The engine's `message` is never rendered.
import { MAX_SIGNAL_CYCLE_SECONDS, MIN_SIGNAL_CYCLE_SECONDS } from '@simtj/contracts';
import type { NetworkContext, ValidationIssue } from '@simtj/scenario-engine';
import type { EditorMessageKey } from '../i18n/editor-messages';

export interface IssueText {
  readonly key: EditorMessageKey;
  readonly params: Readonly<Record<string, string>>;
}

export function featureName(ctx: NetworkContext, id: string | undefined): string {
  if (id === undefined) return '';
  return ctx.edges.get(id)?.name ?? id;
}

export function issueText(issue: ValidationIssue, ctx: NetworkContext): IssueText {
  const [a, b, c] = issue.affectedIds;
  const name = (id: string | undefined): string => featureName(ctx, id);
  switch (issue.code) {
    case 'CONFLICTING_OPERATIONS':
      return {
        key: 'editor.issue.CONFLICTING_OPERATIONS',
        params: { intersection: name(a), roadSegment: name(b) },
      };
    case 'SIGNAL_CYCLE_OUT_OF_RANGE':
      return {
        key: 'editor.issue.SIGNAL_CYCLE_OUT_OF_RANGE',
        params: {
          intersection: name(a),
          min: String(MIN_SIGNAL_CYCLE_SECONDS),
          max: String(MAX_SIGNAL_CYCLE_SECONDS),
        },
      };
    case 'SIGNAL_CYCLE_STILL_OUT_OF_RANGE':
      return {
        key: 'editor.issue.SIGNAL_CYCLE_STILL_OUT_OF_RANGE',
        params: {
          intersection: name(a),
          cycle: String(issue.cycleSeconds ?? ''),
          original: String(issue.baseCycleSeconds ?? ''),
          min: String(MIN_SIGNAL_CYCLE_SECONDS),
          max: String(MAX_SIGNAL_CYCLE_SECONDS),
        },
      };
    case 'TOPOLOGY_DEAD_END':
      return { key: 'editor.issue.TOPOLOGY_DEAD_END', params: { intersection: name(a) } };
    case 'TRANSIT_ROUTE_UNROUTABLE':
      return {
        key: 'editor.issue.TRANSIT_ROUTE_UNROUTABLE',
        params: { route: name(a), fromStop: name(b), toStop: name(c) },
      };
    case 'TRIPS_MAY_REROUTE':
      return { key: 'editor.issue.TRIPS_MAY_REROUTE', params: { roadSegment: name(a) } };
    case 'UNKNOWN_REFERENCE':
      return { key: 'editor.issue.UNKNOWN_REFERENCE', params: { target: name(a) } };
    case 'INVALID_OPERATION_TARGET':
      return { key: 'editor.issue.INVALID_OPERATION_TARGET', params: { target: name(a) } };
    case 'NETWORK_REVISION_MISMATCH':
      return { key: 'editor.issue.NETWORK_REVISION_MISMATCH', params: {} };
    case 'VALIDATION_ERROR':
      return { key: 'editor.issue.VALIDATION_ERROR', params: { target: name(a) } };
  }
}
