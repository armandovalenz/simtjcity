import { createServer, type Server } from 'node:net';
import { isCloudHost } from './egress-guard.js';

export type EgressSource = 'browser' | 'node-host' | 'python-host';
export interface EgressEntry {
  readonly host: string;
  readonly source: EgressSource;
}

export interface EgressLog {
  record(e: EgressEntry): void;
  drain(): readonly EgressEntry[];
}

export function createEgressLog(): EgressLog {
  let entries: EgressEntry[] = [];
  return {
    record(e) {
      entries.push(e);
    },
    drain() {
      const out = entries;
      entries = [];
      return out;
    },
  };
}

/** Serves the log on a Unix socket: one JSON line `{host, source}` per record. */
export function serveEgressLog(log: EgressLog, socketPath: string): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer((conn) => {
      let buf = '';
      conn.setEncoding('utf8');
      conn.on('data', (chunk: string) => {
        buf += chunk;
        let nl = buf.indexOf('\n');
        while (nl >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          try {
            const v = JSON.parse(line) as { host?: unknown; source?: unknown };
            if (typeof v.host === 'string' && (v.source === 'node-host' || v.source === 'python-host')) {
              log.record({ host: v.host, source: v.source });
            }
          } catch {
            // ignore malformed lines
          }
          nl = buf.indexOf('\n');
        }
      });
      conn.on('error', () => undefined);
    });
    server.once('error', reject);
    server.listen(socketPath, () => { resolve(server); });
  });
}

/** Failure text for a drained log; `null` when nothing was recorded. */
export function egressFailure(entries: readonly EgressEntry[]): string | null {
  const first = entries[0];
  return first === undefined ? null : `E2E_LOCAL_CLOUD_EGRESS: ${first.host}`;
}

/** Structural subset of Playwright's BrowserContext used by the guard (keeps this module testable). */
export interface RoutableContext {
  route(
    url: string,
    handler: (route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => Promise<void>,
  ): Promise<void>;
}

export async function installBrowserEgressGuard(ctx: RoutableContext, log: EgressLog): Promise<void> {
  await ctx.route('**/*', async (route) => {
    let host = '';
    try {
      host = new URL(route.request().url()).host;
    } catch {
      host = '';
    }
    if (host !== '' && isCloudHost(host)) {
      log.record({ host, source: 'browser' });
      await route.abort();
      return;
    }
    await route.continue();
  });
}
