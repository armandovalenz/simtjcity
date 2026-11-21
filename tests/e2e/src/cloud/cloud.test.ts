import { describe, expect, it } from 'vitest';
import { parseE2eUsersSecret } from './secret.js';
import { parseDevOutputs } from './cloud-endpoints.js';

const outputs = {
  apiBaseUrl: 'https://api.example.test', iotEndpoint: 'iot.example.test', cognitoRegion: 'us-west-2',
  userPoolId: 'pool', e2eClientId: 'client',
  webRuntimeConfig: { apiBaseUrl: 'https://api.example.test', iotEndpoint: 'iot.example.test', envName: 'dev', fallbackMode: 'off' },
};
const users = [
  ['User_A', 'simtj-scenario-admin'], ['User_B', 'simtj-scenario-runner'], ['User_C', 'simtj-player'],
  ['User_D', 'simtj-admin'], ['User_E', 'simtj-scenario-runner'],
].map(([key, group]) => ({ key, username: `${String(key)}@x.test`, password: 'p', group }));

// @req REQ-INTEGRATED-E2E-01
describe('cloud configuration models', () => {
  it('parses a complete output set', () => { expect(parseDevOutputs(outputs).e2eClientId).toBe('client'); });
  it('names the missing E2E_Client ID', () => {
    const rest: Record<string, unknown> = { ...outputs };
    delete rest['e2eClientId'];
    expect(() => parseDevOutputs(rest)).toThrow('E2E_CLOUD_OUTPUTS_INVALID: e2eClientId');
  });
  it('parses a secret with keys', () => { expect(parseE2eUsersSecret({ users }).users).toHaveLength(5); });
  it('rejects a secret where B and E share a group but lack key (R-INF-2)', () => {
    const noKey = users.map((u) => ({ username: u.username, password: u.password, group: u.group }));
    expect(() => parseE2eUsersSecret({ users: noKey })).toThrow('E2E_USERS_SECRET_INVALID');
  });
});
