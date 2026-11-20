// Module Web Worker: checksum, gunzip, JSON.parse and full contract validation off the main thread
// (PB-5, 8.4 to 8.7). The shell CSP allows `worker-src 'self' blob:`. Trajectory chunks and, with
// `kind: 'signal'`, signal chunks (3d-sumo-scene 8.2) use this one worker.
import {
  decodeChunkBytes,
  decodeSignalBytes,
  signalTransferablesOf,
  transferablesOf,
} from './decode-chunk-bytes';
import type { AnyWorkerRequest, AnyWorkerResponse } from './worker-protocol';

interface WorkerScope {
  onmessage: ((event: MessageEvent<AnyWorkerRequest>) => void) | null;
  postMessage(message: AnyWorkerResponse, transfer: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;
scope.onmessage = (event) => {
  const request = event.data;
  const now = (): number => performance.now();
  if ('kind' in request) {
    void decodeSignalBytes(request, now).then((response) => {
      scope.postMessage(response, signalTransferablesOf(response));
    });
    return;
  }
  void decodeChunkBytes(request, now).then((response) => {
    scope.postMessage(response, transferablesOf(response));
  });
};
