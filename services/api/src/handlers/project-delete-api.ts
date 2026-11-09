// Component `project-delete-api` (design "Function map", IR-019):
// DELETE /projects/{projectId} and GET /projects/{projectId}/deletion. Both use
// the deletion access variant (29.3, 29.9); neither takes an Idempotency-Key.
import { ID_SCHEMAS } from '@simtj/contracts';
import { deleteProject, getProjectDeletion } from '../domain/project-deletion.js';
import { createDispatcher } from '../http/dispatch.js';
import { route } from '../http/pipeline.js';
import {
  createMaxProjectDeletionSecondsReader,
  createProjectDeleteApiDeps,
} from '../runtime/deletion-deps.js';

/** Builds both routes around a per-request reader of `maxProjectDeletionSeconds`. */
export function createProjectDeleteRoutes(readMaxProjectDeletionSeconds: () => Promise<number>) {
  const deleteProjectRoute = route<undefined, undefined, { projectId: string }>(
    {
      routeKey: 'DELETE /projects/{projectId}',
      permission: 'project.delete',
      projectScoped: true,
      idempotent: false,
      deletionVariant: true,
      path: { projectId: ID_SCHEMAS.prj },
      response: 'ProjectDeletionRecord',
    },
    async ({ path, caller, correlationId, deps }) => {
      const result = await deleteProject(deps, {
        projectId: path.projectId,
        sub: caller.sub,
        correlationId,
        maxProjectDeletionSeconds: await readMaxProjectDeletionSeconds(),
      });
      return { status: result.status, body: result.record };
    },
  );

  const getDeletionRoute = route<undefined, undefined, { projectId: string }>(
    {
      routeKey: 'GET /projects/{projectId}/deletion',
      permission: 'project.delete',
      projectScoped: true,
      idempotent: false,
      deletionVariant: true,
      path: { projectId: ID_SCHEMAS.prj },
      response: 'ProjectDeletionRecord',
    },
    async ({ path, deps }) => ({
      status: 200,
      body: await getProjectDeletion(deps.db, path.projectId),
    }),
  );

  return {
    'DELETE /projects/{projectId}': deleteProjectRoute,
    'GET /projects/{projectId}/deletion': getDeletionRoute,
  };
}

export const handler = createDispatcher(
  createProjectDeleteRoutes(createMaxProjectDeletionSecondsReader()),
  createProjectDeleteApiDeps,
);
