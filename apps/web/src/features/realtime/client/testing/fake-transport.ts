// FAKE transport for tests: a scripted `MqttTransport` that records connects, subscriptions and
// `end()` calls and lets a test inject messages and drops. It is not a broker and says nothing
// about IoT Core behaviour.
import type { CloseReason, MqttConnectOptions, MqttConnection, MqttTransport } from '../transport';

export interface FakeConnection extends MqttConnection {
  readonly options: MqttConnectOptions;
  readonly subscribed: string[][];
  readonly unsubscribed: string[][];
  ended: number;
  /** Delivers a message as the broker would. */
  emit(topic: string, payload: Uint8Array | string): void;
  /** Simulates a dropped connection. */
  drop(reason?: CloseReason): void;
}

export type ConnectBehavior = 'ok' | Error | ((o: MqttConnectOptions) => Promise<void> | void);

export interface FakeTransport extends MqttTransport {
  readonly connects: MqttConnectOptions[];
  readonly connections: FakeConnection[];
  /** Queue behaviours for the next connects; once empty, every connect succeeds. */
  script(...behaviors: ConnectBehavior[]): void;
  /** Subscription result for every new connection (default: all granted). */
  failSubscribe: boolean;
}

export function createFakeTransport(): FakeTransport {
  const connects: MqttConnectOptions[] = [];
  const connections: FakeConnection[] = [];
  const queue: ConnectBehavior[] = [];
  const transport: FakeTransport = {
    connects,
    connections,
    failSubscribe: false,
    script(...b) {
      queue.push(...b);
    },
    async connect(o) {
      connects.push(o);
      const behavior = queue.shift() ?? 'ok';
      if (behavior instanceof Error) throw behavior;
      if (typeof behavior === 'function') await behavior(o);
      const messageFns = new Set<(t: string, p: Uint8Array) => void>();
      const closeFns = new Set<(r: CloseReason) => void>();
      let closed = false;
      const conn: FakeConnection = {
        options: o,
        subscribed: [],
        unsubscribed: [],
        ended: 0,
        subscribe(topics) {
          conn.subscribed.push([...topics]);
          return Promise.resolve(
            transport.failSubscribe
              ? { granted: [], failed: [...topics] }
              : { granted: [...topics], failed: [] },
          );
        },
        unsubscribe(topics) {
          conn.unsubscribed.push([...topics]);
          return Promise.resolve();
        },
        onMessage(fn) {
          messageFns.add(fn);
          return () => {
            messageFns.delete(fn);
          };
        },
        onClose(fn) {
          closeFns.add(fn);
          return () => {
            closeFns.delete(fn);
          };
        },
        end() {
          conn.ended += 1;
          closed = true;
          return Promise.resolve();
        },
        emit(topic, payload) {
          if (closed) return;
          const bytes = typeof payload === 'string' ? new TextEncoder().encode(payload) : payload;
          for (const fn of [...messageFns]) fn(topic, bytes);
        },
        drop(reason = 'closed') {
          if (closed) return;
          closed = true;
          for (const fn of [...closeFns]) fn(reason);
        },
      };
      connections.push(conn);
      return conn;
    },
  };
  return transport;
}
