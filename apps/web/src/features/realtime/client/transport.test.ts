// @vitest-environment node
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

class FakeClient extends EventEmitter {
  subscribe = vi.fn();
  unsubscribe = vi.fn();
  end = vi.fn((_force?: boolean, _opts?: unknown, cb?: () => void) => {
    cb?.();
  });
}
const connectMock = vi.fn();
vi.mock('mqtt', () => ({
  default: { connect: (...args: unknown[]) => connectMock(...args) as unknown },
}));

const { createMqttJsTransport, MQTT_JS_OPTIONS } = await import('./transport');

let client: FakeClient;
beforeEach(() => {
  client = new FakeClient();
  connectMock.mockReset();
  connectMock.mockImplementation(() => client);
});

const OPTS = {
  url: 'wss://host/mqtt?token=t',
  clientId: 'sub-0123456789abcdef',
  connectTimeoutMs: 10_000,
};

describe('createMqttJsTransport', () => {
  it('connects with MQTT 5, a clean session, no mqtt.js reconnect, 120 s keepalive and no resubscribe', async () => {
    const p = createMqttJsTransport().connect(OPTS);
    client.emit('connect');
    await p;
    expect(connectMock).toHaveBeenCalledWith(OPTS.url, {
      protocolVersion: 5,
      clean: true,
      reconnectPeriod: 0,
      keepalive: 120,
      resubscribe: false,
      clientId: OPTS.clientId,
      connectTimeout: 10_000,
    });
    expect(MQTT_JS_OPTIONS.reconnectPeriod).toBe(0);
  });

  it('rejects and ends the client when the connection errors or closes before CONNACK', async () => {
    const p = createMqttJsTransport().connect(OPTS);
    client.emit('error', new Error('boom'));
    await expect(p).rejects.toThrow('boom');
    expect(client.end).toHaveBeenCalled();
    const c2 = new FakeClient();
    connectMock.mockImplementation(() => c2);
    const q = createMqttJsTransport().connect(OPTS);
    c2.emit('close');
    await expect(q).rejects.toThrow();
  });

  it('subscribes at QoS 1 and reports refused topics (reason code 128 or more)', async () => {
    const p = createMqttJsTransport().connect(OPTS);
    client.emit('connect');
    const conn = await p;
    client.subscribe.mockImplementation(
      (_t: string[], _o: unknown, cb: (e: null, g: unknown[]) => void) => {
        cb(null, [
          { topic: 'a', qos: 1 },
          { topic: 'b', qos: 128 },
        ]);
      },
    );
    await expect(conn.subscribe(['a', 'b'])).resolves.toEqual({ granted: ['a'], failed: ['b'] });
    expect(client.subscribe).toHaveBeenCalledWith(['a', 'b'], { qos: 1 }, expect.any(Function));
    client.subscribe.mockImplementation((_t: string[], _o: unknown, cb: (e: Error) => void) => {
      cb(new Error('denied'));
    });
    await expect(conn.subscribe(['a'])).rejects.toThrow('denied');
  });

  it('delivers messages as Uint8Array copies and stops after unsubscribing the listener', async () => {
    const p = createMqttJsTransport().connect(OPTS);
    client.emit('connect');
    const conn = await p;
    const got: Array<[string, Uint8Array]> = [];
    const off = conn.onMessage((t, payload) => got.push([t, payload]));
    client.emit('message', 't', Buffer.from([1, 2, 3]));
    off();
    client.emit('message', 't', Buffer.from([4]));
    expect(got).toHaveLength(1);
    expect(got[0]?.[1]).toBeInstanceOf(Uint8Array);
    expect([...(got[0]?.[1] ?? [])]).toEqual([1, 2, 3]);
  });

  it('reports only the first close reason, once', async () => {
    const p = createMqttJsTransport().connect(OPTS);
    client.emit('connect');
    const conn = await p;
    const reasons: string[] = [];
    conn.onClose((r) => reasons.push(r));
    client.emit('error', new Error('x'));
    client.emit('close');
    expect(reasons).toEqual(['error']);
  });

  it('end() forces the client closed', async () => {
    const p = createMqttJsTransport().connect(OPTS);
    client.emit('connect');
    const conn = await p;
    await conn.end();
    expect(client.end).toHaveBeenCalledWith(true, {}, expect.any(Function));
  });
});
