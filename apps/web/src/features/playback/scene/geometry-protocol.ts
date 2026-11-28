// Messages between the geometry loader and its Web Worker (Requirement 4.4). The worker answers
// with JSON strings of the four collections, so the main thread parses them one per task, and
// with a category only on failure: never an error message, a stack or the document.
import type { SceneCounts } from '@simtj/playback';

export interface GeometryRequest {
  id: number;
  bytes: ArrayBuffer;
  /** The network revision of the run; a document of another revision is invalid (4.3). */
  networkRevisionId: string;
}

export type GeometryFailureReason = 'TOO_LARGE' | 'NOT_JSON' | 'CONTRACT' | 'REVISION_MISMATCH';

/** A head as the signals controller needs it: no geometry, only identity. */
export interface HeadRef {
  headId: string;
  tlsId: string;
  tlsLinkIndex: number;
}

/** A traffic signal (SUMO `tlLogic`) as the replay selection needs it. */
export interface SignalRef {
  tlsId: string;
  /** Junctions this signal controls (`junction.tlsId`), possibly empty. */
  junctionIds: string[];
  /** WGS84 `[longitude, latitude]`: the first controlled junction, else the first head. */
  position: [number, number];
  /** Controlled links that have a head in the scene; `null` when the signal has none. */
  linkCount: number | null;
}
export type GeometryResponse =
  | {
      id: number;
      ok: true;
      surfaces: string;
      markings: string;
      arrows: string;
      heads: string;
      counts: SceneCounts;
      headRefs: HeadRef[];
      signals: SignalRef[];
      /** Every `tlsId` the document names, for the signal chunk check (8.4). */
      knownTlsIds: string[];
      parseMs: number;
      buildMs: number;
    }
  | { id: number; ok: false; reason: GeometryFailureReason };
