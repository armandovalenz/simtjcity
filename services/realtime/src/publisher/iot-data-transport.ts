// IoT Core data-plane transport (AWS SDK v3). The SDK's own retries are off so the publisher's
// policy is the only retry loop. The endpoint comes from IOT_DATA_ENDPOINT (gap X-03).
import { IoTDataPlaneClient, PublishCommand } from '@aws-sdk/client-iot-data-plane';
import type { IotDataPort } from './publisher.js';

export function createIotDataTransport(o: {
  endpoint?: string;
  requestTimeoutMs?: number;
  region?: string;
}): IotDataPort {
  const endpoint = o.endpoint ?? process.env['IOT_DATA_ENDPOINT'];
  if (endpoint === undefined || endpoint.trim().length === 0) {
    throw new Error('IOT_DATA_ENDPOINT is required');
  }
  const timeout = o.requestTimeoutMs ?? 2000;
  const client = new IoTDataPlaneClient({
    endpoint: endpoint.startsWith('https://') ? endpoint : `https://${endpoint}`,
    maxAttempts: 1,
    ...(o.region === undefined ? {} : { region: o.region }),
    requestHandler: { requestTimeout: timeout, connectionTimeout: timeout },
  });
  return {
    async publish(m) {
      await client.send(
        new PublishCommand({ topic: m.topic, payload: m.payload, qos: m.qos, retain: m.retain }),
      );
    },
  };
}
