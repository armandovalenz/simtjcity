// Reference model of Run_Api access (Property 14, Requirement 18.15). It is built from the raw
// grants of `PERMISSION_MATRIX` and from the pipeline order of the design, and shares no code
// with `src/api/authz.ts` (`decideAccess`, `ENDPOINT_PERMISSIONS`) or with `authorize`.
// `fixtures/authz-model-cases.json` is its enumerated output; a drift check fails when the
// committed file differs from what this model produces.
import { fileURLToPath } from 'node:url';
import { PERMISSION_MATRIX, ROLES, type Permission, type Role } from '@simtj/contracts';

export const MODEL_ENDPOINTS = [
  'POST /runs',
  'GET /runs/{runId}',
  'GET /runs/{runId}/results',
  'POST /runs/{runId}/cancel',
  'GET /scenarios/{scenarioId}/runs',
] as const;
export type ModelEndpoint = (typeof MODEL_ENDPOINTS)[number];

/** Which permission(s) each route needs: any one grants access (design pipeline step 6). */
const NEEDS: Readonly<Record<ModelEndpoint, readonly Permission[]>> = {
  'POST /runs': ['run.create'],
  'GET /runs/{runId}': ['run.viewLive', 'run.replay'],
  'GET /runs/{runId}/results': ['run.replay'],
  'POST /runs/{runId}/cancel': ['run.cancel'],
  'GET /scenarios/{scenarioId}/runs': ['project.view'],
};

/** The shapes of the `cognito:groups` claim a caller can present. */
export const CLAIM_SHAPES = [
  'simtj-admin',
  'simtj-scenario-admin',
  'simtj-scenario-runner',
  'simtj-player',
  'no-groups',
  'two-roles',
  'unknown-group',
] as const;
export type ClaimShape = (typeof CLAIM_SHAPES)[number];

export const PROJECT_STATES = ['EXISTS', 'DELETING', 'ABSENT'] as const;
export type ProjectState = (typeof PROJECT_STATES)[number];

export type Expected = 'ALLOW' | '403' | '404';

export interface ModelCase {
  readonly endpoint: ModelEndpoint;
  readonly claims: ClaimShape;
  readonly isMember: boolean;
  readonly project: ProjectState;
  readonly isCreator: boolean;
  readonly expected: Expected;
}

/** The `cognito:groups` value of a shape; `undefined` means the claim is absent. */
export function groupsOf(shape: ClaimShape): string[] | undefined {
  switch (shape) {
    case 'no-groups':
      return undefined;
    case 'two-roles':
      return ['simtj-admin', 'simtj-player'];
    case 'unknown-group':
      return ['guests'];
    default:
      return [shape];
  }
}

function roleOf(shape: ClaimShape): Role | null {
  return ROLES.find((r) => r === shape) ?? null;
}

export function expectedOutcome(c: Omit<ModelCase, 'expected'>): Expected {
  // 18.1, 18.2: exactly one known role, or nothing else is looked at.
  const role = roleOf(c.claims);
  if (role === null) return '403';
  // 18.3: a project that is absent or being deleted is not found, for an Admin too.
  if (c.project !== 'EXISTS') return '404';
  // 18.4: a non-Admin who is not a member gets the same answer as a missing project.
  if (role !== 'simtj-admin' && !c.isMember) return '404';
  // 18.5, 18.8, 18.9: the grants of the matrix, with the creator rule for cancel.
  const grants = NEEDS[c.endpoint].map((permission) => PERMISSION_MATRIX[role][permission]);
  if (grants.includes('ALLOW')) return 'ALLOW';
  if (grants.includes('ALLOW_IF_RUN_CREATOR') && c.isCreator) return 'ALLOW';
  return '403';
}

export function buildModelCases(): ModelCase[] {
  const cases: ModelCase[] = [];
  for (const endpoint of MODEL_ENDPOINTS) {
    for (const claims of CLAIM_SHAPES) {
      for (const isMember of [false, true]) {
        for (const project of PROJECT_STATES) {
          for (const isCreator of [false, true]) {
            const base = { endpoint, claims, isMember, project, isCreator };
            cases.push({ ...base, expected: expectedOutcome(base) });
          }
        }
      }
    }
  }
  return cases;
}

export function serializeModelCases(cases: readonly ModelCase[] = buildModelCases()): string {
  return `${JSON.stringify(cases, null, 2)}\n`;
}

/** Where the enumerated cases are committed. */
export const MODEL_CASES_PATH = fileURLToPath(
  new URL('../../fixtures/authz-model-cases.json', import.meta.url),
);
