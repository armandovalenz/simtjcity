// Module Web Worker: parse, validate and build the scene collections off the main thread
// (Requirement 4.4). The shell CSP allows `worker-src 'self' blob:`.
import { processGeometry } from './geometry-core';
import type { GeometryRequest, GeometryResponse } from './geometry-protocol';

interface WorkerScope {
  onmessage: ((event: MessageEvent<GeometryRequest>) => void) | null;
  postMessage(message: GeometryResponse): void;
}

const scope = self as unknown as WorkerScope;
scope.onmessage = (event) => {
  scope.postMessage(processGeometry(event.data, () => performance.now()));
};
