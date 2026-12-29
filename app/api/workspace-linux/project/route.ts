import type {NextRequest} from 'next/server';
import {validRunId} from '@/lib/playground/input';
import {parseProjectBackup} from '@/lib/playground/project-storage';
import {workspaceProjectEnvironment} from '@/lib/playground/project-environment';
import {FIRST_PROJECT, isProjectId} from '@/lib/playground/projects';
import {
  conflict, missingProject, projectApi, projectDatabase, projectError, projectJson, projectStore, readProjectBody, storageError,
} from '@/lib/playground/project-api';

export const runtime = 'nodejs';

function target(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  if ([...params.keys()].some(key => key !== 'id') || params.getAll('id').length > 1) return null;
  const id = params.get('id') ?? FIRST_PROJECT;
  return isProjectId(id) ? {id, explicitFirst: id === FIRST_PROJECT && params.has('id')} : null;
}

export const GET = projectApi(async (req, user) => {
  const selected = target(req);
  if (!selected) return projectError('invalidProject', 400);
  const db = projectDatabase();
  if (!db) return storageError();
  const store = projectStore(db, user.id, selected.id);
  if (selected.explicitFirst) {
    const error = await store.checkFirst(true);
    if (error) return error;
  }
  const {data, error} = await store.read();
  if (error) return error;
  if (!data && selected.id !== FIRST_PROJECT) return missingProject();
  return projectJson({owner: user.id, project: data && {revision: data.revision, backup: data.backup}});
});

export const PUT = projectApi(async (req, user) => {
  const selected = target(req);
  if (!selected) return projectError('invalidProject', 400);
  const value = await readProjectBody(req);
  const backup = parseProjectBackup(value);
  if (!backup || !value) return projectError('Invalid workspace backup', 400);
  const {owner, base, revision} = value;
  if (owner !== user.id) return projectError('Workspace account changed', 403);
  if (!(base === null || validRunId(base)) || !validRunId(revision) || base === revision) {
    return projectError('Invalid workspace revision', 400);
  }
  if (base === null && selected.id !== FIRST_PROJECT) return conflict();
  const db = projectDatabase();
  if (!db) return storageError();
  const store = projectStore(db, user.id, selected.id);
  if (selected.explicitFirst) {
    const error = await store.checkFirst(base === null);
    if (error) return error;
  }
  const result = base === null
    ? await db.from('workspace_project_backups').insert({
      user_id: user.id, environment: workspaceProjectEnvironment(), revision, backup,
    }).select('revision').abortSignal(AbortSignal.timeout(8000)).maybeSingle()
    : await store.write(base, revision, backup);
  if (result.data?.revision === revision) return projectJson({revision});
  if (result.error && result.error.code !== '23505') return storageError();
  // An interrupted response may have committed. Never recreate a missing
  // project or match the same revision in another project during a retry.
  const existing = await store.head();
  if (existing.error) return storageError();
  if (!existing.data && selected.id !== FIRST_PROJECT) return missingProject();
  return existing.data?.revision === revision ? projectJson({revision}) : conflict();
});
