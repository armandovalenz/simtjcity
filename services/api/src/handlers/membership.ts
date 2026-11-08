// Component `membership` (design "Function map"): GET/POST /projects/{projectId}/members
// and GET/PUT/DELETE /projects/{projectId}/members/{userSub}. Every route needs
// `project.members.manage` (22.1).
import { ID_SCHEMAS, UuidSchema, type CreateMembershipRequest } from '@simtj/contracts';
import { addMember, deleteMember, getMember, listMembers } from '../domain/membership.js';
import { createDispatcher } from '../http/dispatch.js';
import { MEMBER_LIST_LIMITS, resolveLimit } from '../http/paging.js';
import { route } from '../http/pipeline.js';
import { createProjectComponentDeps } from '../runtime/deps.js';

const projectPath = { projectId: ID_SCHEMAS.prj };
const memberPath = { projectId: ID_SCHEMAS.prj, userSub: UuidSchema };

/** `GET /projects/{projectId}/members?limit&cursor` (22.10). */
export const listMembersRoute = route<
  undefined,
  { limit?: number; cursor?: string },
  { projectId: string }
>(
  {
    routeKey: 'GET /projects/{projectId}/members',
    permission: 'project.members.manage',
    projectScoped: true,
    idempotent: false,
    query: 'PageQuery',
    path: projectPath,
    response: 'ProjectMemberListResponse',
  },
  async ({ path, query, caller, deps, requestId, correlationId }) => {
    const limit = resolveLimit(query.limit, MEMBER_LIST_LIMITS);
    const page = await listMembers(
      {
        db: deps.db,
        cognito: deps.cognito,
        clock: deps.clock,
        // The value is never logged, only the fact (22.11).
        onInvalidAttribute: () => {
          deps.logger.log('warn', 'stored_contract.invalid', {
            requestId,
            correlationId,
            projectId: path.projectId,
            errorCode: 'MEMBER_ATTRIBUTE_INVALID',
          });
        },
      },
      { projectId: path.projectId, sub: caller.sub, limit, cursor: query.cursor },
    );
    return { status: 200, body: page };
  },
);

/** `GET /projects/{projectId}/members/{userSub}`. */
export const getMemberRoute = route<undefined, undefined, { projectId: string; userSub: string }>(
  {
    routeKey: 'GET /projects/{projectId}/members/{userSub}',
    permission: 'project.members.manage',
    projectScoped: true,
    idempotent: false,
    path: memberPath,
    response: 'ProjectMembership',
  },
  async ({ path, deps }) => ({
    status: 200,
    body: await getMember(deps.db, path.projectId, path.userSub),
  }),
);

/** `PUT /projects/{projectId}/members/{userSub}`: 201 for a new item, 200 for the stored one (22.4, 22.5). */
export const putMemberRoute = route<undefined, undefined, { projectId: string; userSub: string }>(
  {
    routeKey: 'PUT /projects/{projectId}/members/{userSub}',
    permission: 'project.members.manage',
    projectScoped: true,
    idempotent: false,
    path: memberPath,
    response: 'ProjectMembership',
  },
  async ({ path, caller, deps }) => {
    const written = await addMember(deps, {
      projectId: path.projectId,
      addedBy: caller.sub,
      target: { userSub: path.userSub },
    });
    return { status: written.created ? 201 : 200, body: written.membership };
  },
);

/** `POST /projects/{projectId}/members` with exactly one of `userSub` or `email` (22.2). */
export const addMemberRoute = route<CreateMembershipRequest, undefined, { projectId: string }>(
  {
    routeKey: 'POST /projects/{projectId}/members',
    permission: 'project.members.manage',
    projectScoped: true,
    idempotent: true,
    body: 'CreateMembershipRequest',
    path: projectPath,
    response: 'ProjectMembership',
  },
  async ({ path, body, caller, deps }) => {
    const target =
      body.userSub !== undefined ? { userSub: body.userSub } : { email: body.email ?? '' };
    const written = await addMember(deps, {
      projectId: path.projectId,
      addedBy: caller.sub,
      target,
    });
    return { status: written.created ? 201 : 200, body: written.membership };
  },
);

/** `DELETE /projects/{projectId}/members/{userSub}`: 204 whether or not it existed (22.9). */
export const deleteMemberRoute = route<
  undefined,
  undefined,
  { projectId: string; userSub: string }
>(
  {
    routeKey: 'DELETE /projects/{projectId}/members/{userSub}',
    permission: 'project.members.manage',
    projectScoped: true,
    idempotent: false,
    path: memberPath,
    response: { empty: true },
  },
  async ({ path, deps }) => {
    await deleteMember(deps.db, path.projectId, path.userSub);
    return { status: 204 };
  },
);

export const handler = createDispatcher(
  {
    'GET /projects/{projectId}/members': listMembersRoute,
    'GET /projects/{projectId}/members/{userSub}': getMemberRoute,
    'PUT /projects/{projectId}/members/{userSub}': putMemberRoute,
    'POST /projects/{projectId}/members': addMemberRoute,
    'DELETE /projects/{projectId}/members/{userSub}': deleteMemberRoute,
  },
  createProjectComponentDeps,
);
