import {createClient} from '@supabase/supabase-js';
import {NextResponse, type NextRequest} from 'next/server';
import {withApiAuth} from '@/app/auth/withApiAuth';
import {validRunId} from '@/lib/playground/input';
import {MAX_PROJECT_REQUEST, parseProjectBackup} from '@/lib/playground/project-storage';
import {workspaceProjectEnvironment} from '@/lib/playground/project-environment';

export const runtime = 'nodejs';
const json = (body: object, status = 200) => NextResponse.json(body, {
  status, headers: {'Cache-Control': 'private, no-store'},
});
const failed = () => json({error: 'Workspace storage unavailable'}, 503);

function database() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? createClient(url, key, {auth: {persistSession: false, autoRefreshToken: false}}) : null;
}

async function readSave(req: Request, limit = MAX_PROJECT_REQUEST) {
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json' ||
    Number(req.headers.get('content-length')) > limit || !req.body) return null;
  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let size = 0;
  let body = '';
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) return JSON.parse(body + decoder.decode());
      size += value.byteLength;
      if (size > limit) return null;
      body += decoder.decode(value, {stream: true});
    }
  } catch { return null; }
  finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

const load = withApiAuth(async (_req, user) => {
  const db = database();
  if (!db) return failed();
  const {data, error} = await db.from('workspace_project_backups').select('revision, backup')
    .eq('user_id', user.id).eq('environment', workspaceProjectEnvironment()).abortSignal(AbortSignal.timeout(8000)).maybeSingle();
  if (error || (data && (!validRunId(data.revision) || !parseProjectBackup(data.backup)))) return failed();
  return json({owner: user.id, project: data});
});

const save = withApiAuth(async (req, user) => {
  const value: unknown = await readSave(req);
  const backup = parseProjectBackup(value);
  if (!backup || !value || typeof value !== 'object') return json({error: 'Invalid workspace backup'}, 400);
  const {owner, base, revision} = value as Record<string, unknown>;
  if (owner !== user.id) return json({error: 'Workspace account changed'}, 403);
  if (!(base === null || validRunId(base)) || !validRunId(revision) || base === revision) {
    return json({error: 'Invalid workspace revision'}, 400);
  }
  const db = database();
  if (!db) return failed();
  const table = db.from('workspace_project_backups');
  const env = workspaceProjectEnvironment();
  const result = base === null
    ? await table.insert({user_id: user.id, environment: env, revision, backup}).select('revision')
      .abortSignal(AbortSignal.timeout(8000)).maybeSingle()
    : await table.update({revision, backup, updated_at: new Date().toISOString()})
      .eq('user_id', user.id).eq('environment', env).eq('revision', base).select('revision')
      .abortSignal(AbortSignal.timeout(8000)).maybeSingle();
  if (result.data?.revision === revision) return json({revision});
  if (result.error && result.error.code !== '23505') return failed();
  // Retrying the same revision is safe if the server already committed it.
  const existing = await db.from('workspace_project_backups').select('revision')
    .eq('user_id', user.id).eq('environment', env).abortSignal(AbortSignal.timeout(8000)).maybeSingle();
  if (existing.error) return failed();
  return existing.data?.revision === revision ? json({revision}) : json({error: 'Workspace changed in another session'}, 409);
});

function allowed(req: NextRequest) {
  const origin = req.headers.get('origin');
  return req.headers.get('sec-fetch-site') !== 'cross-site' && (!origin || origin === req.nextUrl.origin);
}

export const GET = (req: NextRequest) => allowed(req) ? load(req) : json({error: 'Forbidden origin'}, 403);
export const PUT = (req: NextRequest) => allowed(req) ? save(req) : json({error: 'Forbidden origin'}, 403);
