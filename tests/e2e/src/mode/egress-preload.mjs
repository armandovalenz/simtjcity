// Node preload (`--import`): records and refuses lookups of cloud hosts. Sources of truth for the
// suffixes: src/mode/egress-guard.ts (a unit test keeps this list equal).
import dns from 'node:dns';
import net from 'node:net';

const SUFFIXES = ['.amazonaws.com', '.amazoncognito.com'];
const socketPath = process.env.SIMTJ_EGRESS_SOCKET;

function isCloudHost(host) {
  if (typeof host !== 'string') return false;
  const h = host.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  return SUFFIXES.some((s) => h.endsWith(s));
}

function report(host, done) {
  if (!socketPath) return done();
  const c = net.createConnection({ path: socketPath });
  c.on('error', () => done());
  c.on('connect', () => c.end(JSON.stringify({ host, source: 'node-host' }) + '\n', done));
}

const origLookup = dns.lookup;
dns.lookup = function lookup(hostname, ...rest) {
  if (isCloudHost(hostname)) {
    const cb = rest[rest.length - 1];
    report(hostname, () => {
      const err = Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname} (blocked by E2E egress guard)`), { code: 'ENOTFOUND', hostname });
      if (typeof cb === 'function') cb(err);
    });
    return {};
  }
  return origLookup.call(this, hostname, ...rest);
};

const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connect(...args) {
  const o = args[0];
  const host = o && typeof o === 'object' && !Array.isArray(o) ? o.host : undefined;
  if (isCloudHost(host)) {
    report(host, () => this.destroy(Object.assign(new Error(`connect blocked: ${host}`), { code: 'ENOTFOUND' })));
    return this;
  }
  return origConnect.apply(this, args);
};
