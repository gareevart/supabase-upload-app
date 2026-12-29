import 'server-only';
import {createClient} from '@supabase/supabase-js';
import {NextResponse, type NextRequest} from 'next/server';
import {withApiAuth} from '@/app/auth/withApiAuth';
import type {SharedFileState} from './collaboration';
import {validRunId} from './input';
import {workspaceProjectEnvironment} from './project-environment';
import {MAX_PROJECT_REQUEST, parseProjectBackup, type ProjectBackup} from './project-storage';
import {FIRST_PROJECT, projectType} from './projects';

export const projectJson = (body: object, status = 200) => NextResponse.json(body, {
  status, headers: {'Cache-Control': 'private, no-store'},
});
export const projectError = (error: string, status: number) => projectJson({error}, status);
export const storageError = () => projectError('unavailable', 503);
export const missingProject = () => projectError('notFound', 404);
export const conflict = () => projectError('conflict', 409);

export function projectApi(handler: Parameters<typeof withApiAuth>[0]) {
  const authenticated = withApiAuth(handler);
  return (req: NextRequest) => {
    const origin = req.headers.get('origin');
    if (req.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== req.nextUrl.origin)) {
      return projectError('Forbidden origin', 403);
    }
    return authenticated(req);
  };
}

export function projectDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? createClient(url, key, {auth: {persistSession: false, autoRefreshToken: false}}) : null;
}

export async function readProjectBody(req: Request, limit = MAX_PROJECT_REQUEST): Promise<Record<string, unknown> | null> {
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json' ||
      Number(req.headers.get('content-length')) > limit || !req.body) return null;
  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let size = 0;
  let body = '';
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) {
        const input = JSON.parse(body + decoder.decode());
        return input && typeof input === 'object' && !Array.isArray(input) ? input : null;
      }
      size += value.byteLength;
      if (size > limit) return null;
      body += decoder.decode(value, {stream: true});
    }
  } catch { return null; }
  finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

type Database = NonNullable<ReturnType<typeof projectDatabase>>;
type Stored = {revision: string; backup: ProjectBackup; collaboration?: SharedFileState | null};

// The first project's source of truth remains the legacy row. All other
// projects live in the catalog and are scoped to account, environment and ID.
export function projectStore(db: Database, owner: string, id: string) {
  const env = workspaceProjectEnvironment();
  const first = id === FIRST_PROJECT;
  const table = first ? 'workspace_project_backups' : 'workspace_projects';
  const timeout = () => AbortSignal.timeout(8000);

  async function checkFirst(allowMissing = false) {
    // A new account can have a pre-catalog, unsent first save in IndexedDB.
    // A tombstone must never be mistaken for that missing first save.
    const {data, error} = await db.from('workspace_projects').select('deleted_at')
      .eq('user_id', owner).eq('environment', env).eq('id', FIRST_PROJECT)
      .abortSignal(timeout()).maybeSingle();
    return error ? storageError() : data?.deleted_at || (!data && !allowMissing) ? missingProject() : null;
  }

  async function read(collaborating = false) {
    const query = db.from(table).select(collaborating ? 'revision, backup, collaboration' : 'revision, backup')
      .eq('user_id', owner).eq('environment', env);
    if (!first) query.eq('id', id).is('deleted_at', null);
    const {data, error} = await query.abortSignal(timeout()).maybeSingle<Stored>();
    if (error) return {error: storageError()};
    if (!data) return {data: null};
    const backup = parseProjectBackup(data.backup);
    if (!validRunId(data.revision) || !backup) return {error: storageError()};
    return {data: {revision: data.revision, backup, collaboration: data.collaboration}};
  }

  async function write(base: string, revision: string, backup: ProjectBackup, collaboration?: SharedFileState) {
    const query = db.from(table).update({
      revision, backup, updated_at: new Date().toISOString(),
      ...(!first && {kind: projectType(backup.workspace)}),
      ...(collaboration && {collaboration}),
    }).eq('user_id', owner).eq('environment', env).eq('revision', base);
    if (!first) query.eq('id', id).is('deleted_at', null);
    return query.select('revision').abortSignal(timeout()).maybeSingle();
  }

  async function head() {
    const query = db.from(table).select('revision').eq('user_id', owner).eq('environment', env);
    if (!first) query.eq('id', id).is('deleted_at', null);
    return query.abortSignal(timeout()).maybeSingle();
  }

  return {read, write, head, checkFirst};
}
