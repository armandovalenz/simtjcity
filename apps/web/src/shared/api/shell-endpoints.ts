// The 13 shell endpoints (design "Shell endpoints"). Every type is `ContractOf<…>` from
// `@simtj/contracts`; no shape is declared locally.
import {
  AllowlistUserSchema,
  ID_SCHEMAS,
  ProjectSchema,
  UuidSchema,
  pageResponseSchema,
  type ContractOf,
} from '@simtj/contracts';
import type { z } from 'zod';
import { defineEndpoint } from './define-endpoint';

// TODO(G-1): `ProjectPage` and `AllowlistUserPage` are not registered contracts on this branch
// (contracts PR #7). Until that merges, the page schemas are composed from the contracts' own
// `pageResponseSchema` and item schemas, and carried as `interimResponse`. When the contracts
// register them, replace each `interimResponse` with `response: 'ProjectPage'` or
// `response: 'AllowlistUserPage'` and delete the two aliases below.
const InterimProjectPageSchema = pageResponseSchema(ProjectSchema);
const InterimAllowlistUserPageSchema = pageResponseSchema(AllowlistUserSchema);
type ProjectPage = z.output<typeof InterimProjectPageSchema>;
type AllowlistUserPage = z.output<typeof InterimAllowlistUserPageSchema>;

type Project = ContractOf<'Project'>;
type ProjectDeletionRecord = ContractOf<'ProjectDeletionRecord'>;
type AllowlistUser = ContractOf<'AllowlistUser'>;

const projectParams = { projectId: ID_SCHEMAS.prj } as const;
const memberParams = { projectId: ID_SCHEMAS.prj, userSub: UuidSchema } as const;
const userParams = { userSub: UuidSchema } as const;

export const projectsList = defineEndpoint<undefined, ProjectPage>({
  id: 'projects.list',
  method: 'GET',
  path: '/projects',
  response: null,
  interimResponse: InterimProjectPageSchema, // TODO(G-1): 'ProjectPage'
  success: [200],
  cache: true,
});

export const projectsGet = defineEndpoint<undefined, Project>({
  id: 'projects.get',
  method: 'GET',
  path: '/projects/{projectId}',
  params: projectParams,
  response: 'Project',
  success: [200],
  cache: true,
});

export const projectsCreate = defineEndpoint<ContractOf<'CreateProjectRequest'>, Project>({
  id: 'projects.create',
  method: 'POST',
  path: '/projects',
  request: 'CreateProjectRequest',
  response: 'Project',
  success: [201],
});

export const projectsDelete = defineEndpoint<undefined, ProjectDeletionRecord>({
  id: 'projects.delete',
  method: 'DELETE',
  path: '/projects/{projectId}',
  params: projectParams,
  response: 'ProjectDeletionRecord',
  success: [202, 200],
});

export const projectsDeletion = defineEndpoint<undefined, ProjectDeletionRecord>({
  id: 'projects.deletion',
  method: 'GET',
  path: '/projects/{projectId}/deletion',
  params: projectParams,
  response: 'ProjectDeletionRecord',
  success: [200],
  cache: false,
});

export const membersList = defineEndpoint<undefined, ContractOf<'ProjectMemberListResponse'>>({
  id: 'members.list',
  method: 'GET',
  path: '/projects/{projectId}/members',
  params: projectParams,
  response: 'ProjectMemberListResponse',
  success: [200],
  cache: false,
});

export const membersAdd = defineEndpoint<
  ContractOf<'CreateMembershipRequest'>,
  ContractOf<'ProjectMembership'>
>({
  id: 'members.add',
  method: 'POST',
  path: '/projects/{projectId}/members',
  params: projectParams,
  request: 'CreateMembershipRequest',
  response: 'ProjectMembership',
  success: [201, 200],
  sendsTargetEmail: true,
});

export const membersRemove = defineEndpoint<undefined, null>({
  id: 'members.remove',
  method: 'DELETE',
  path: '/projects/{projectId}/members/{userSub}',
  params: memberParams,
  response: null,
  success: [204],
});

export const usersList = defineEndpoint<undefined, AllowlistUserPage>({
  id: 'users.list',
  method: 'GET',
  path: '/admin/users',
  response: null,
  interimResponse: InterimAllowlistUserPageSchema, // TODO(G-1): 'AllowlistUserPage'
  success: [200],
  cache: false,
});

export const usersAdd = defineEndpoint<ContractOf<'CreateAllowlistUserRequest'>, AllowlistUser>({
  id: 'users.add',
  method: 'POST',
  path: '/admin/users',
  request: 'CreateAllowlistUserRequest',
  response: 'AllowlistUser',
  success: [201, 200],
  sendsTargetEmail: true,
});

export const usersChangeRole = defineEndpoint<ContractOf<'ChangeRoleRequest'>, AllowlistUser>({
  id: 'users.changeRole',
  method: 'PUT',
  path: '/admin/users/{userSub}/role',
  params: userParams,
  request: 'ChangeRoleRequest',
  response: 'AllowlistUser',
  success: [200],
});

export const usersDisable = defineEndpoint<undefined, AllowlistUser>({
  id: 'users.disable',
  method: 'POST',
  path: '/admin/users/{userSub}/disable',
  params: userParams,
  response: 'AllowlistUser',
  success: [200],
});

export const usersEnable = defineEndpoint<undefined, AllowlistUser>({
  id: 'users.enable',
  method: 'POST',
  path: '/admin/users/{userSub}/enable',
  params: userParams,
  response: 'AllowlistUser',
  success: [200],
});

export const SHELL_ENDPOINTS = {
  'projects.list': projectsList,
  'projects.get': projectsGet,
  'projects.create': projectsCreate,
  'projects.delete': projectsDelete,
  'projects.deletion': projectsDeletion,
  'members.list': membersList,
  'members.add': membersAdd,
  'members.remove': membersRemove,
  'users.list': usersList,
  'users.add': usersAdd,
  'users.changeRole': usersChangeRole,
  'users.disable': usersDisable,
  'users.enable': usersEnable,
} as const;
