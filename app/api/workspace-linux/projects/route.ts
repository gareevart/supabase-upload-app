import {validRunId} from '@/lib/playground/input';
import {parseProjectBackup} from '@/lib/playground/project-storage';
import {workspaceProjectEnvironment} from '@/lib/playground/project-environment';
import {FIRST_PROJECT, isProjectId, isProjectName, projectType, type ProjectInfo} from '@/lib/playground/projects';
import {
  conflict, missingProject, projectApi, projectDatabase, projectError, projectJson, projectStore, readProjectBody, storageError,
} from '@/lib/playground/project-api';

export const runtime = 'nodejs';

const invalid = () => projectError('invalidProject', 400);
const wrongOwner = () => projectError('Workspace account changed', 403);
const databaseError = (code: string) => code === '23505' ? projectError('duplicateName', 409) : storageError();
const timeout = () => AbortSignal.timeout(8000);

export const GET = projectApi(async (_req, user) => {
  const db = projectDatabase();
  if (!db) return storageError();
  const {data, error} = await db.from('workspace_projects').select('id, name, kind, revision, updated_at')
    .eq('user_id', user.id).eq('environment', workspaceProjectEnvironment()).is('deleted_at', null)
    .order('updated_at', {ascending: false}).order('id').abortSignal(timeout());
  if (error || !data) return storageError();
  const projects: ProjectInfo[] = data.map(row => ({
    id: row.id, name: row.name ?? '', type: row.kind, revision: row.revision, updatedAt: row.updated_at,
  }));
  return projectJson({owner: user.id, projects});
});

export const POST = projectApi(async (req, user) => {
  const value = await readProjectBody(req);
  if (!value || !isProjectName(value.name)) return invalid();
  if (value.owner !== user.id) return wrongOwner();
  const db = projectDatabase();
  if (!db) return storageError();

  // The browser supplies only text on import. For an exact duplicate, copy
  // the archive from a specific saved revision in this account and environment.
  let backup;
  if ('copyFrom' in value) {
    if ('backup' in value || !value.copyFrom || typeof value.copyFrom !== 'object') return invalid();
    const source = value.copyFrom as Record<string, unknown>;
    if (!isProjectId(source.id) || !validRunId(source.revision)) return invalid();
    const store = projectStore(db, user.id, source.id);
    if (source.id === FIRST_PROJECT) {
      const problem = await store.checkFirst();
      if (problem) return problem;
    }
    const {data, error} = await store.read();
    if (error) return error;
    if (!data) return missingProject();
    if (source.revision !== data.revision) return conflict();
    backup = data.backup;
  } else {
    backup = parseProjectBackup(value.backup);
    if (!backup || backup.archive !== null) return invalid();
  }
  const id = crypto.randomUUID();
  const {error} = await db.from('workspace_projects').insert({
    user_id: user.id, environment: workspaceProjectEnvironment(), id,
    name: value.name.normalize('NFC'), kind: projectType(backup.workspace), revision: crypto.randomUUID(), backup,
  }).abortSignal(timeout());
  return error ? databaseError(error.code) : projectJson({id});
});

function editProject(remove: boolean) {
  return projectApi(async (req, user) => {
    const value = await readProjectBody(req, 4096);
    if (!value) return invalid();
    if (value.owner !== user.id) return wrongOwner();
    const {id, name, revision, updatedAt} = value;
    if (!isProjectId(id) || !validRunId(revision) || (!remove && !isProjectName(name)) ||
        typeof updatedAt !== 'string' ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(updatedAt) ||
        !Number.isFinite(Date.parse(updatedAt))) return invalid();
    const db = projectDatabase();
    if (!db) return storageError();
    // Renaming a project should not invalidate an editor's file revision.
    // Check both metadata and content versions before applying this mutation.
    const stamp = new Date(Math.max(Date.now(), Date.parse(updatedAt) + 1)).toISOString();
    const changes = remove
      ? {deleted_at: stamp, updated_at: stamp}
      : {name: (name as string).normalize('NFC'), updated_at: stamp};
    const {data, error} = await db.from('workspace_projects').update(changes)
      .eq('user_id', user.id).eq('environment', workspaceProjectEnvironment()).eq('id', id).is('deleted_at', null)
      .eq('revision', revision).eq('updated_at', updatedAt).select('id').abortSignal(timeout()).maybeSingle();
    if (error) return databaseError(error.code);
    return data ? projectJson({id}) : conflict();
  });
}

export const PATCH = editProject(false);
export const DELETE = editProject(true);
