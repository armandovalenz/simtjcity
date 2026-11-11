// Module Web Worker: checksum, gunzip, JSON.parse and full contract validation off the main thread
// (PB-5, 8.4 to 8.7). The shell CSP allows `worker-src 'self' blob:`.
import { decodeChunkBytes, transferablesOf } from './decode-chunk-bytes';
import type { WorkerRequest, WorkerResponse } from './worker-protocol';

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse, transfer: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  void decodeChunkBytes(event.data, () => performance.now()).then((response) => {
    scope.postMessage(response, transferablesOf(response));
  });
};
