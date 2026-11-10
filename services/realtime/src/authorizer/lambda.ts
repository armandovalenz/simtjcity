// Lambda entry. Reads the configuration once at container init and fails closed: a bad
// configuration throws here, so every invocation errors and the `Errors` alarm fires.
import { loadAuthorizerConfig } from './config.js';
import { createAuthorizerHandler } from './handler.js';
import { createDynamoClient, createDynamoLookups } from './ports.js';
import { createTokenVerifier } from './token.js';

const config = loadAuthorizerConfig(process.env);
const lookups = createDynamoLookups({
  client: createDynamoClient(config.region),
  simulationsTable: config.simulationsTable,
  projectsTable: config.projectsTable,
});

export const handler = createAuthorizerHandler({
  config,
  verifier: createTokenVerifier({ userPoolId: config.userPoolId, clientIds: config.clientIds }),
  runs: lookups.runs,
  projects: lookups.projects,
  members: lookups.members,
  clock: { nowMs: () => Date.now() },
  log: (line) => {
    console.log(line);
  },
});
