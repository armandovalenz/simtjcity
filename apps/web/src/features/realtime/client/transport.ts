// MQTT transport port and the mqtt.js adapter (design "Browser: transport and URL", RT-7).
// `mqtt` is imported only here, so it lands in the lazily loaded `realtime` chunk.
// The package's browser ESM bundle (the `browser`/`import` export condition) has a default export
// only, so the named `connect` import would fail the production build.
import mqtt, { type MqttClient } from 'mqtt';

export type CloseReason = 'closed' | 'error' | 'offline';

export interface MqttConnectOptions {
  /** Contains the access token: pass it to `connect` and drop it. Never log or store it. */
  url: string;
  clientId: string;
  connectTimeoutMs: number;
}

export interface MqttConnection {
  subscribe(
    topics: readonly string[],
  ): Promise<{ granted: readonly string[]; failed: readonly string[] }>;
  unsubscribe(topics: readonly string[]): Promise<void>;
  onMessage(fn: (topic: string, payload: Uint8Array) => void): () => void;
  /** Called at most once per connection, with the first reason. */
  onClose(fn: (reason: CloseReason) => void): () => void;
  end(): Promise<void>;
}

export interface MqttTransport {
  /** Rejects on failure. */
  connect(o: MqttConnectOptions): Promise<MqttConnection>;
}

export const MQTT_JS_OPTIONS = {
  protocolVersion: 5,
  clean: true,
  reconnectPeriod: 0,
  keepalive: 120,
  resubscribe: false,
} as const;

/** MQTT 5 and 3.1.1 both report a refused subscription with a reason code of 128 or more. */
const SUBSCRIBE_FAILURE_CODE = 128;

function wrap(client: MqttClient): MqttConnection {
  let closeFired = false;
  const closeListeners = new Set<(r: CloseReason) => void>();
  const fireClose = (reason: CloseReason): void => {
    if (closeFired) return;
    closeFired = true;
    for (const fn of [...closeListeners]) fn(reason);
  };
  client.on('close', () => {
    fireClose('closed');
  });
  client.on('error', () => {
    fireClose('error');
  });
  client.on('offline', () => {
    fireClose('offline');
  });

  return {
    subscribe(topics) {
      return new Promise((resolve, reject) => {
        client.subscribe([...topics], { qos: 1 }, (err, granted) => {
          if (err) {
            reject(err);
            return;
          }
          const failed = (granted ?? [])
            .filter((g) => g.qos >= SUBSCRIBE_FAILURE_CODE)
            .map((g) => g.topic);
          resolve({
            granted: (granted ?? [])
              .filter((g) => g.qos < SUBSCRIBE_FAILURE_CODE)
              .map((g) => g.topic),
            failed,
          });
        });
      });
    },
    unsubscribe(topics) {
      return new Promise((resolve) => {
        client.unsubscribe([...topics], () => {
          resolve();
        });
      });
    },
    onMessage(fn) {
      const handler = (topic: string, payload: Uint8Array): void => {
        fn(topic, Uint8Array.from(payload));
      };
      client.on('message', handler);
      return () => {
        client.off('message', handler);
      };
    },
    onClose(fn) {
      closeListeners.add(fn);
      return () => {
        closeListeners.delete(fn);
      };
    },
    end() {
      return new Promise((resolve) => {
        client.end(true, {}, () => {
          resolve();
        });
      });
    },
  };
}

export interface MqttJsTransportOptions {
  /**
   * MQTT protocol version. Production uses the default, 5. The local `aedes` broker of the G4
   * harness speaks 3.1.1 only, so the local test passes 4.
   */
  protocolVersion?: 4 | 5;
}
export function createMqttJsTransport(options: MqttJsTransportOptions = {}): MqttTransport {
  return {
    connect(o) {
      return new Promise<MqttConnection>((resolve, reject) => {
        const client = mqtt.connect(o.url, {
          ...MQTT_JS_OPTIONS,
          ...(options.protocolVersion === undefined
            ? {}
            : { protocolVersion: options.protocolVersion }),
          clientId: o.clientId,
          connectTimeout: o.connectTimeoutMs,
        });
        const fail = (err: unknown): void => {
          client.removeListener('connect', ok);
          client.removeListener('error', fail);
          client.removeListener('close', closed);
          client.end(true);
          reject(err instanceof Error ? err : new Error('MQTT connection failed'));
        };
        const closed = (): void => {
          fail(new Error('MQTT connection closed before CONNACK'));
        };
        const ok = (): void => {
          client.removeListener('error', fail);
          client.removeListener('close', closed);
          resolve(wrap(client));
        };
        client.once('connect', ok);
        client.once('error', fail);
        client.once('close', closed);
      });
    },
  };
}
